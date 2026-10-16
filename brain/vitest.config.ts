/**
 * Two projects:
 * - `workers`: tests that need the real Workers runtime (Durable Object + SQLite, the Worker entry). They run inside
 *   workerd via @cloudflare/vitest-plugin. Put them in test/core/** or name them *.workers.test.ts.
 * - `unit`: everything else under test/ runs in plain Node (fast, no bindings).
 */
import { cloudflareTest } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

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
              bindings: { OWNER_TOKEN: 'test-owner-token', OPENROUTER_API_KEY: 'test-openrouter-key', PUBLIC_URL: 'https://brain.test' },
            },
          }),
        ],
        test: { name: 'workers', include: workersInclude, testTimeout: 20_000 },
      },
      {
        test: { name: 'unit', include: ['test/**/*.test.ts'], exclude: [...workersInclude, '**/node_modules/**'], environment: 'node' },
      },
    ],
  },
})
