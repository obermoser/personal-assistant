import { google } from '@ai-sdk/google'
import { logger, webhooks } from '@trigger.dev/sdk'
import { chat, defaultStorage } from '@trigger.dev/sdk/ai'
import { generateText, isStepCount } from 'ai'
import { buildAssistantInstructions } from './assistant-instructions.js'
import { getWebTools } from './web-tools.js'

// Chat replies: newest Flash, reliable at multi-step tool use (web lookups) at a moderate price.
const model = google('gemini-3.8-flash')
// Background conversation summaries (compaction) need no tools, so use the cheapest model.
const summaryModel = google('gemini-3.5-flash-lite')

// Telegram caps a single message at 4096 characters.
const TELEGRAM_MAX_MESSAGE_LENGTH = 4096

// Minimal slice of the Telegram Update object that the bot needs.
// https://core.telegram.org/bots/api#update
type TelegramUpdate = {
  update_id: number
  message?: {
    message_id: number
    chat: { id: number }
    from?: { id: number }
    text?: string
  }
}

type TelegramHandle = { chatId: number }

const telegramApi = async (method: string, body: Record<string, unknown>) => {
  const token = process.env.TELEGRAM_BOT_TOKEN
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not set')

  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = (await res.json()) as {
    ok: boolean
    description?: string
    result?: { message_id?: number }
  }
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description}`)
  return data.result
}

const splitMessage = (text: string) => {
  const chunks: string[] = []
  for (let i = 0; i < text.length; i += TELEGRAM_MAX_MESSAGE_LENGTH) {
    chunks.push(text.slice(i, i + TELEGRAM_MAX_MESSAGE_LENGTH))
  }
  return chunks
}

// Hosted, verified webhook endpoint on Trigger.dev. Register its URL with Telegram's setWebhook.
// Telegram sends the `secret_token` given to setWebhook in `X-Telegram-Bot-Api-Secret-Token`;
// store the same value as this endpoint's signing secret.
export const telegramEndpoint = webhooks.endpoint.define({
  id: 'telegram',
  source: webhooks.custom<TelegramUpdate>(
    {
      scheme: 'shared-secret',
      placement: 'header',
      fieldName: 'x-telegram-bot-api-secret-token',
      // Telegram retries undelivered updates with the same update_id: dedupe on it.
      idempotencyField: { from: 'body', name: 'update_id' },
    },
    {
      // Telegram treats a JSON webhook response as a Bot API call; answer with an empty 200.
      response: { acceptedBody: 'empty' },
      setupPrompt:
        "Call the Telegram Bot API's setWebhook with this URL as `url`, the signing secret as `secret_token` and allowed_updates ['message'].",
    },
  ),
})

// Telegram as a chat frontend: each text message becomes a turn on a durable session keyed to the
// Telegram chat, and the reply is posted back with sendMessage.
const telegramChannel = chat.channels.custom({
  id: 'telegram',
  endpoint: telegramEndpoint,
  // Only text messages reach the agent; edits, stickers, photos, ... are recorded as FILTERED.
  filter: 'event.message.text != null',
  // One session (and therefore one conversation memory) per Telegram chat.
  key: 'telegram-{event.message.chat.id}',
  inbound: (event) => ({
    message: event.message?.text ?? '',
    externalUserId: event.message?.from ? String(event.message.from.id) : undefined,
    externalMessageId: event.message ? String(event.message.message_id) : undefined,
  }),
  bind: (event): TelegramHandle | null =>
    event.message ? { chatId: event.message.chat.id } : null,
  // Show "typing..." while the model works (Telegram clears it after ~5s or on the next message).
  lifecycle: async (state, ctx) => {
    const chatId = ctx.handle?.chatId ?? ctx.event?.message?.chat.id
    if (state === 'working' && chatId) {
      await telegramApi('sendChatAction', { chat_id: chatId, action: 'typing' })
    }
  },
  outbound: (reply) => (reply.text.trim() ? { text: reply.text.trim() } : null),
  send: async (message, ctx) => {
    const chatId = ctx.handle?.chatId ?? ctx.event?.message?.chat.id
    if (!chatId) throw new Error('No Telegram chat to reply to')

    const replyTo = ctx.event?.message?.message_id
    let ref: string | undefined
    for (const [i, text] of splitMessage(message.text).entries()) {
      const sent = await telegramApi('sendMessage', {
        chat_id: chatId,
        text,
        // Quote the user's message on the first chunk only.
        ...(i === 0 && replyTo ? { reply_parameters: { message_id: replyTo } } : {}),
      })
      ref ??= sent?.message_id ? String(sent.message_id) : undefined
    }
    return { ref }
  },
  errorMessage: 'Sorry, something went wrong while generating a reply.',
})

export const telegramAgent = chat.agent({
  id: 'telegram-agent',
  channels: [telegramChannel],
  // Conversation memory without a database: after every turn the runtime saves the transcript
  // (UIMessages + compaction state) as a snapshot in Trigger.dev's object storage, and loads it
  // back when a new run boots for the same chat. This is the default; set explicitly for clarity.
  storage: defaultStorage,
  // Declared here (not only on streamText) so tool results survive history re-conversion on later turns.
  // Resolved per turn; empty (no lookups) when FIRECRAWL_API_KEY is missing.
  tools: () => getWebTools(),
  // The system prompt carries today's date, so it is rebuilt every turn instead of being static.
  onTurnStart: async () => {
    chat.prompt.set(buildAssistantInstructions())
  },
  // Telegram chats never "end", so cap the context: once it grows large, summarise it. The summary
  // is persisted in the transcript's state, so later runs start from it instead of the full history.
  compaction: {
    shouldCompact: ({ totalTokens }) => (totalTokens ?? 0) > 50_000,
    summarize: async ({ messages }) => {
      const { text } = await generateText({
        model: summaryModel,
        messages: [
          ...messages,
          {
            role: 'user',
            content:
              'Summarize this conversation concisely, keeping facts about the user, their preferences and any open tasks.',
          },
        ],
      })
      logger.log('Compacted Telegram conversation')
      return text
    },
  },
  // Stay warm briefly for quick follow-ups, then suspend (no compute) until the next message.
  idleTimeoutInSeconds: 30,
  run: async ({ messages, tools, signal, streamText }) =>
    // Use the streamText from the run argument: it carries the system prompt and compaction.
    streamText({
      model,
      messages,
      tools,
      // Room for a lookup chain (discover source -> read contract -> query -> answer) plus a fallback.
      stopWhen: isStepCount(10),
      abortSignal: signal,
      maxOutputTokens: 1024,
    }),
})
