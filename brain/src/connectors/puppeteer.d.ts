/** The slice of @cloudflare/puppeteer the browser agent uses (see puppeteer.js for why it's hand-typed). */
export interface Page {
  setViewport(v: { width: number; height: number }): Promise<void>
  goto(url: string, opts?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle0' | 'networkidle2'; timeout?: number }): Promise<unknown>
  evaluate(expression: string): Promise<unknown>
  screenshot(opts?: { type?: 'png' | 'jpeg'; fullPage?: boolean }): Promise<Uint8Array>
  waitForNetworkIdle(opts?: { idleTime?: number; timeout?: number }): Promise<void>
  click(selector: string, opts?: { clickCount?: number }): Promise<void>
  type(selector: string, text: string, opts?: { delay?: number }): Promise<void>
  $(selector: string): Promise<unknown | null>
  focus(selector: string): Promise<void>
  keyboard: { press(key: string): Promise<void> }
  goBack(opts?: { timeout?: number }): Promise<unknown>
  url(): string
}

export interface Browser {
  newPage(): Promise<Page>
  close(): Promise<void>
}

declare const puppeteer: {
  launch(endpoint: Fetcher, opts?: { keep_alive?: number }): Promise<Browser>
}

export default puppeteer
