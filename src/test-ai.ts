import { runs, tasks } from '@trigger.dev/sdk'
import { Hono } from 'hono'
import type { generateTextTask } from './trigger/generate-text.js'

// TEMPORARY public test endpoint: GET /test/ai?prompt=...
// Triggers the `generate-text` Trigger.dev task and waits briefly for its output.
// Remove this file, its mount in app.ts and src/trigger/generate-text.ts when done testing.

const MAX_PROMPT_LENGTH = 500
const WAIT_TIMEOUT_MS = 30_000
const POLL_INTERVAL_MS = 1_000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const testAi = new Hono()

testAi.get('/ai', async (c) => {
  const prompt = c.req.query('prompt')?.trim() || 'Tell me a fun fact about the Alps.'
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return c.json({ error: `prompt must be at most ${MAX_PROMPT_LENGTH} characters` }, 400)
  }

  const handle = await tasks.trigger<typeof generateTextTask>('generate-text', { prompt })

  const deadline = Date.now() + WAIT_TIMEOUT_MS
  while (Date.now() < deadline) {
    const run = await runs.retrieve<typeof generateTextTask>(handle.id)
    if (run.isSuccess && run.output) {
      return c.json({ runId: run.id, prompt, text: run.output.text })
    }
    if (run.isCompleted) {
      return c.json({ runId: run.id, status: run.status, error: run.error?.message }, 502)
    }
    await sleep(POLL_INTERVAL_MS)
  }

  // Still running (e.g. no worker online): hand back the run id instead of hanging.
  return c.json({ runId: handle.id, status: 'PENDING' }, 202)
})

export default testAi
