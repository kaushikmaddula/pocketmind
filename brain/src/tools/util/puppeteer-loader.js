// Plain JS on purpose: @cloudflare/puppeteer's typings reference @types/node, whose timer globals break the
// Workers-typed program. TypeScript reads the minimal types in puppeteer-loader.d.ts instead; Wrangler bundles this.
export const loadPuppeteer = () => import('@cloudflare/puppeteer').then((m) => m.default)
