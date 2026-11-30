import { google } from '@ai-sdk/google'
import { AbortTaskRunError, logger, task } from '@trigger.dev/sdk'
import { generateText } from 'ai'

// TEMPORARY: backs the public GET /test/ai endpoint. Remove together with src/test-ai.ts.

const model = google('gemini-3.5-flash-lite')

const MAX_PROMPT_LENGTH = 500

type GenerateTextPayload = { prompt: string }

export const generateTextTask = task({
  id: 'generate-text',
  maxDuration: 60,
  retry: { maxAttempts: 2 },
  run: async (payload: GenerateTextPayload, { signal }) => {
    const prompt = payload.prompt?.trim()
    if (!prompt || prompt.length > MAX_PROMPT_LENGTH) {
      throw new AbortTaskRunError(`prompt must be 1-${MAX_PROMPT_LENGTH} characters`)
    }

    const { text, usage, finishReason } = await generateText({
      model,
      instructions: 'You are a helpful assistant. Keep replies concise and use plain text.',
      prompt,
      maxOutputTokens: 1024,
      abortSignal: signal,
    })

    logger.log('Generated text', { usage, finishReason })

    return { text, finishReason, usage }
  },
})
