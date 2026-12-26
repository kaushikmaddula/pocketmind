/**
 * Two projects:
 * - `workers`: tests that need the real Workers runtime (Durable Object + SQLite, the Worker entry). They run inside
 *   workerd via @cloudflare/vitest-plugin. Put them in test/core/** or name them *.workers.test.ts.
 * - `unit`: everything else under test/ runs in plain Node (fast, no bindings).
 */
import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { existsSync, readFileSync } from 'node:fs'
import { defineConfig } from 'vitest/config'

/** LIVE=1 reads OPENROUTER_API_KEY from .dev.vars (gitignored) for the opt-in live tests. */
function liveKey(): string {
  if (process.env.LIVE_OPENROUTER_KEY) return process.env.LIVE_OPENROUTER_KEY
  if (process.env.LIVE !== '1' || !existsSync('.dev.vars')) return ''
  return /^OPENROUTER_API_KEY=(.+)$/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1]?.trim() ?? ''
}

const workersInclude = ['test/core/**/*.test.ts', 'test/**/*.workers.test.ts']

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [
          cloudflareTest({
            wrangler: { configPath: './wrangler.jsonc' },
            remoteBindings: false,
            miniflare: {
              bindings: {
                OWNER_TOKEN: 'test-owner-token',
                OPENROUTER_API_KEY: 'test-openrouter-key',
                PUBLIC_URL: 'https://brain.test',
                // opt-in live tests (test/core/live.test.ts); empty = skipped
                LIVE_OPENROUTER_KEY: liveKey(),
              },
            },
          }),
        ],
        test: {
          name: 'workers',
          include: workersInclude,
          testTimeout: 20_000,
          // The Cloudflare pool inlines Vitest's entire warm module cache in one
          // WebSocket message. After PDF.js loads that exceeds workerd's limit.
          // Fetch modules individually in this pool and keep caching for Node.
          fsModuleCache: false,
        },
      },
      {
        test: { name: 'unit', include: ['test/**/*.test.ts'], exclude: [...workersInclude, '**/node_modules/**'], environment: 'node' },
      },
    ],
  },
})
