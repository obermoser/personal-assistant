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
  build: {
    // firecrawl-aisdk lazily imports just-bash (only for its sandbox tools, which we don't use).
    // Bundled, its native optional deps (node-liblzma, @mongodb-js/zstd) are auto-detected as
    // required externals and fail to compile in the image (no pkg-config). Kept external, they
    // stay optional dependencies of just-bash and npm simply skips them.
    external: ['just-bash'],
  },
})
