import { defineConfig } from '@trigger.dev/sdk'

export default defineConfig({
  project: 'proj_dnsihjyakjhkqhvivbhj',
  runtime: 'node',
  logLevel: 'log',
  // Max compute time per run in seconds
  maxDuration: 300,
  retries: {
    enabledInDev: true,
    default: {
      maxAttempts: 3,
      minTimeoutInMs: 1000,
      maxTimeoutInMs: 10000,
      factor: 2,
      randomize: true,
    },
  },
  dirs: ['./src/trigger'],
})
