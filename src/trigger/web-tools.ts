import { logger } from '@trigger.dev/sdk'
import { type ToolSet, tool } from 'ai'
import { AlexandriaTools, FirecrawlTools } from 'firecrawl-aisdk'
import { z } from 'zod'

// Live-web and structured-data tools for the assistant, backed by Firecrawl (web search + page
// reading) and Firecrawl's Alexandria catalogue (ready-made data sources: marketplaces, listings,
// prices, odds, filings, reviews, jobs, ...). Both read FIRECRAWL_API_KEY from the environment.
//
// Tool names and descriptions are deliberately vendor-neutral: the model sees them and users of
// the bot must never hear about "Firecrawl" or "Alexandria".

// Approximate cap on what a single tool result may add to the model context. Alexandria results
// are returned verbatim, so large listings are truncated here; web tools use maxResponseTokens.
const MAX_TOOL_RESULT_CHARS = 40_000

const capResult = (result: unknown) => {
  const json = JSON.stringify(result)
  if (json.length <= MAX_TOOL_RESULT_CHARS) return result
  return {
    truncated: true,
    note: 'Result was too large and has been cut off. Answer from what is here or narrow the request (filters, smaller limit) instead of repeating the same call.',
    partialResult: json.slice(0, MAX_TOOL_RESULT_CHARS),
  }
}

const createWebTools = () => {
  const web = FirecrawlTools({
    search: { limit: 5 },
    scrape: { onlyMainContent: true },
    // Live browser sessions are slow and costly for a chat bot; search + read covers most requests.
    interact: false,
    maxResponseTokens: 8_000,
  })

  const catalogue = AlexandriaTools()

  // Free discovery: find which data source covers a need and read its input contract.
  const findDataSources = tool({
    description: [
      'Find ready-made live data sources (structured, sourced records) for a request, and read their input contracts. Free to call.',
      'Covers e.g. tickets and events, prediction markets, stocks (insider trades, analyst ratings, earnings/SEC filings), sports and fantasy projections, flights and hotels, restaurant reservations, fitness classes, local businesses and their reviews, contractor ratings, rentals and homes for sale, flood zones, job postings, companies and people (B2B), ad libraries, social/creator stats, product prices across stores, resale values, streaming catalogues, campsites, app store ratings, earthquakes, startup funding, AI models, crypto yields, software reviews, laws and regulations, and more.',
      'Step 1: call with `query` describing the data you need (e.g. "open restaurant reservations tonight", "Polymarket odds for an event") to get matching providers and capabilities.',
      'Step 2: call again with `providers` and `capabilities` set to the chosen one to get its full contract (required inputs, options, pagination). Never guess options without reading the contract.',
      'Call with no arguments to browse categories, or with `urls` to find sources for a specific website.',
    ].join('\n'),
    inputSchema: z.object({
      query: z.string().optional().describe('Semantic description of the data needed.'),
      categories: z.array(z.string()).optional(),
      providers: z.array(z.string()).optional(),
      capabilities: z.array(z.string()).optional(),
      urls: z.array(z.string()).optional(),
      limit: z.number().int().min(1).max(50).optional(),
      offset: z.number().int().min(0).optional(),
    }),
    execute: async (input, options) => {
      // biome-ignore lint/style/noNonNullAssertion: AlexandriaTools always defines execute.
      const result = await catalogue.findTools.execute!({ limit: 10, offset: 0, ...input }, options)
      return capResult(result)
    },
  })

  // Paid execution of a data source discovered with findDataSources.
  const queryDataSource = tool({
    description: [
      'Run a live data source found with findDataSources and get its records. Billed per call, so read the contract first, pass only options the contract declares, and do not repeat an identical call.',
      'Results can include an error with a code (e.g. invalid options): fix the options from the error and retry once, or fall back to webSearch.',
    ].join('\n'),
    inputSchema: z.object({
      provider: z.string().describe('Provider slug from findDataSources.'),
      capability: z.string().describe('Capability address from findDataSources.'),
      options: z
        .record(z.string(), z.unknown())
        .optional()
        .describe("Inputs exactly as declared in the capability's contract."),
    }),
    execute: async ({ provider, capability, options: capabilityOptions }, options) => {
      // biome-ignore lint/style/noNonNullAssertion: AlexandriaTools always defines execute.
      const result = await catalogue.scrape.execute!(
        { provider, capability, options: capabilityOptions ?? {}, responseMode: 'inline' },
        options,
      )
      return capResult(result)
    },
  })

  return {
    webSearch: web.search,
    readWebPage: web.scrape,
    findDataSources,
    queryDataSource,
  }
}

let cached: ToolSet | undefined

// Built lazily: FirecrawlTools() throws without FIRECRAWL_API_KEY, and task files are imported at
// deploy/index time. Without a key the assistant keeps working, just without live lookups.
export const getWebTools = (): ToolSet => {
  if (cached) return cached
  if (!process.env.FIRECRAWL_API_KEY) {
    logger.warn('FIRECRAWL_API_KEY is not set: web lookups are disabled')
    return {}
  }
  cached = createWebTools()
  return cached
}
