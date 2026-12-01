## Hono CLI

Run `npx hono --help` first, and use the CLI instead of a dev server.

## Railway environment variables

When syncing environment variables to Railway (e.g. via the `use-railway` skill or `railway variables`), **never** push `TRIGGER_SECRET_KEY`. The local value is a dev key, not the production one, and Railway's existing value must not be overwritten. Exclude it from every sync, bulk upload, or `.env` import.