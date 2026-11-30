import { timingSafeEqual } from 'node:crypto'
import { Hono } from 'hono'

// Minimal slice of the Telegram Update object that the echo bot needs.
// https://core.telegram.org/bots/api#update
type TelegramUpdate = {
  update_id: number
  message?: {
    message_id: number
    chat: { id: number }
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

  // Echo by replying to the webhook with a Bot API method call.
  // copyMessage works for text, photos, stickers, voice, documents, etc.
  return c.json({
    method: 'copyMessage',
    chat_id: message.chat.id,
    from_chat_id: message.chat.id,
    message_id: message.message_id,
  })
})

export default telegram
