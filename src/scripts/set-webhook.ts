// Registers the Trigger.dev hosted `telegram` webhook endpoint with Telegram.
// Usage: WEBHOOK_URL=<Webhook URL from the Trigger.dev dashboard> npm run set-webhook
// TELEGRAM_WEBHOOK_SECRET must equal the endpoint's signing secret on Trigger.dev
// (`npx trigger.dev@latest webhooks set-secret telegram --env prod --from-env TELEGRAM_WEBHOOK_SECRET`).
const token = process.env.TELEGRAM_BOT_TOKEN
const secret = process.env.TELEGRAM_WEBHOOK_SECRET
const url = process.env.WEBHOOK_URL

if (!token || !secret || !url) {
  console.error('TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and WEBHOOK_URL must be set')
  process.exit(1)
}

const res = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    url,
    secret_token: secret,
    allowed_updates: ['message'],
    // Skip updates queued against the old Hono webhook.
    drop_pending_updates: true,
  }),
})

const data = (await res.json()) as { ok: boolean; description?: string }
console.log(data)
if (!data.ok) process.exit(1)
