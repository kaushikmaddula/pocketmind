// Re-export of @cloudflare/puppeteer behind a hand-written .d.ts (puppeteer.d.ts). The package's own types pull in
// @types/node globally, which breaks the Workers timer types the rest of the Brain is checked against.
export { default } from '@cloudflare/puppeteer'
