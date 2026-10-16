/** The slice of @cloudflare/puppeteer that renderPage uses (see puppeteer-loader.js for why it's hand-typed). */
export interface PRequest {
  resourceType(): string
  url(): string
  abort(): Promise<void>
  continue(): Promise<void>
}
export interface PPage {
  setViewport(v: { width: number; height: number }): Promise<void>
  setRequestInterception(on: boolean): Promise<void>
  on(event: 'request', fn: (req: PRequest) => void): void
  goto(url: string, opts: { waitUntil: 'networkidle2' | 'load' | 'domcontentloaded'; timeout: number }): Promise<unknown>
  content(): Promise<string>
  title(): Promise<string>
  url(): string
  close(): Promise<void>
}
export interface PBrowser {
  newPage(): Promise<PPage>
  close(): Promise<void>
  disconnect(): Promise<void> | void
}
export interface PSession {
  sessionId: string
  connectionId?: string
}
export interface Puppeteer {
  launch(endpoint: Fetcher, opts?: { keep_alive?: number }): Promise<PBrowser>
  connect(endpoint: Fetcher, sessionId: string): Promise<PBrowser>
  sessions(endpoint: Fetcher): Promise<PSession[]>
}
export declare const loadPuppeteer: () => Promise<Puppeteer>
