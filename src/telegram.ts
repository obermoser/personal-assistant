import { timingSafeEqual } from 'node:crypto'
import { google } from '@ai-sdk/google'
import { generateText } from 'ai'
import { Hono } from 'hono'

// Cheap, fast Gemini model for chat replies.
const model = google('gemini-3.5-flash-lite')

// Minimal slice of the Telegram Update object that the bot needs.
// https://core.telegram.org/bots/api#update
type TelegramUpdate = {
  update_id: number
  message?: {
    message_id: number
    chat: { id: number }
    text?: string
  }
}

const secretsMatch = (received: string | undefined, expected: string) => {
  if (!received) return false
  const a = Buffer.from(received)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

const telegram = new Hono()

telegram.post('/webhook', async (c) => {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET
  if (!secret) {
    console.error('TELEGRAM_WEBHOOK_SECRET is not set')
    return c.json({ error: 'Webhook not configured' }, 500)
  }

  // Telegram sends the secret_token given to setWebhook in this header.
  if (!secretsMatch(c.req.header('X-Telegram-Bot-Api-Secret-Token'), secret)) {
    return c.json({ error: 'Unauthorized' }, 401)
  }

  let update: TelegramUpdate
  try {
    update = await c.req.json<TelegramUpdate>()
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400)
  }

  const message = update.message
  if (!message) {
    // Other update types (edits, callbacks, ...): acknowledge so Telegram doesn't retry.
    return c.body(null, 200)
  }

  if (!message.text) {
    return c.json({
      method: 'sendMessage',
      chat_id: message.chat.id,
      text: 'Sorry, I can only handle text messages for now.',
    })
  }

  let reply: string
  try {
    const { text } = await generateText({
      model,
      instructions:
        'You are a helpful personal assistant chatting via Telegram. Keep replies concise and use plain text.',
      prompt: message.text,
      timeout: 25_000,
    })
    reply = text.trim() || 'Sorry, I could not come up with a reply.'
  } catch (error) {
    console.error('AI generation failed', error)
    reply = 'Sorry, something went wrong while generating a reply.'
  }

  // Reply to the webhook with a Bot API method call (Telegram caps text at 4096 chars).
  return c.json({
    method: 'sendMessage',
    chat_id: message.chat.id,
    text: reply.slice(0, 4096),
    reply_parameters: { message_id: message.message_id },
  })
})

export default telegram
