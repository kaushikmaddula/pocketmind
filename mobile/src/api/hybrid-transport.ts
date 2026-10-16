/**
 * Real Brain first; demo Brain for route families the deployed Brain doesn't serve yet.
 *
 * The Brain is being built module by module. When it answers `404 No route for /v1/<family>…`, that whole
 * family (memories, tasks, library…) is served by the in-app demo Brain for a few minutes, then the real
 * one is asked again. Settings → Brain connection lists what is currently demo data, so nothing is hidden.
 * A plain resource 404 ("Conversation not found") is passed through untouched.
 */
import { create } from 'zustand'
import { BrainError } from './errors'
import type { FileSource, Method, RequestOptions, StreamEvent, Transport, UploadFile } from './transport'

const RETRY_MS = 5 * 60_000

export const useDemoFamilies = create<{ families: Record<string, number> }>(() => ({ families: {} }))

export function familyOf(path: string): string {
  return path.replace(/^\/+/, '').split(/[/?]/)[0] ?? ''
}

export function isMissingRoute(err: unknown): boolean {
  return err instanceof BrainError && err.code === 'not_found' && /^no route/i.test(err.message)
}

export class HybridTransport implements Transport {
  readonly kind = 'http' as const

  constructor(
    private readonly real: Transport,
    private readonly demo: () => Transport,
    private readonly now: () => number = Date.now,
  ) {}

  get label(): string {
    return this.real.label
  }

  private useDemo(path: string): boolean {
    const until = useDemoFamilies.getState().families[familyOf(path)]
    return until !== undefined && until > this.now()
  }

  private markDemo(path: string) {
    const family = familyOf(path)
    useDemoFamilies.setState((s) => ({ families: { ...s.families, [family]: this.now() + RETRY_MS } }))
  }

  private markReal(path: string) {
    const family = familyOf(path)
    if (useDemoFamilies.getState().families[family] === undefined) return
    useDemoFamilies.setState((s) => {
      const families = { ...s.families }
      delete families[family]
      return { families }
    })
  }

  async request<T>(method: Method, path: string, options?: RequestOptions): Promise<T> {
    if (this.useDemo(path)) return this.demo().request<T>(method, path, options)
    try {
      const result = await this.real.request<T>(method, path, options)
      this.markReal(path)
      return result
    } catch (err) {
      if (!isMissingRoute(err)) throw err
      this.markDemo(path)
      return this.demo().request<T>(method, path, options)
    }
  }

  async *stream(method: Method, path: string, options?: RequestOptions): AsyncIterable<StreamEvent> {
    if (this.useDemo(path)) {
      yield* this.demo().stream(method, path, options)
      return
    }
    let started = false
    try {
      for await (const e of this.real.stream(method, path, options)) {
        started = true
        yield e
      }
    } catch (err) {
      if (started || !isMissingRoute(err)) throw err
      this.markDemo(path)
      yield* this.demo().stream(method, path, options)
    }
  }

  upload(file: UploadFile) {
    return this.real.upload(file)
  }

  fileSource(url: string): FileSource {
    // demo attachments are local files; real ones need the token
    return /^(file:|data:)/.test(url) ? { uri: url } : this.real.fileSource(url)
  }

  async oauthStartUrl(connectorId: string, returnUrl: string): Promise<string | null> {
    if (this.useDemo('/connectors')) return this.demo().oauthStartUrl(connectorId, returnUrl)
    try {
      return await this.real.oauthStartUrl(connectorId, returnUrl)
    } catch (err) {
      if (!isMissingRoute(err)) throw err
      this.markDemo('/connectors')
      return this.demo().oauthStartUrl(connectorId, returnUrl)
    }
  }
}
