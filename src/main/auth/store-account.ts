import type { AccountStore, LibraryGame, Result } from '../../shared/types'
import type { AuthStatus } from '../auth-contract'
import { describeError } from '../errors'
import { asArray, asObject, fetchJson, HttpStatusError, realSystem, type Fetch, type System } from '../providers/system'
import { SecretChanged, type SecretFile } from './secret-file'

export interface SavedCookie {
  name: string
  value: string
  domain: string
  path: string
  secure: boolean
  httpOnly: boolean
  /** Only for the exact domain. */
  hostOnly: boolean
  sameSite?: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  /** In seconds. Missing for one that ends with the browser. */
  expirationDate?: number
}

/** What stays on this PC of a sign-in, encrypted. Never the password, which the app does not see. */
export interface SavedSignIn {
  cookies: SavedCookie[]
  /** What a store keeps outside its cookies. */
  values?: Record<string, string>
  /** Display name only. */
  accountName?: string
  expired?: true
}

export type SignedIn = Pick<SavedSignIn, 'accountName' | 'values'>

export interface StoreSite {
  store: AccountStore
  name: string
  /** The store's own page. */
  signInUrl: string
  /** Cookies of other sites, for example of a Google sign-in, are never kept. */
  cookieDomains: string[]
  /** Whether this page can mean that the user is signed in. Asked before `check`, which can send a request. */
  mayBeDone(url: URL): boolean
  /** undefined while the user is not signed in. `read`: values that the page keeps in this browser. */
  check(ask: Ask, read: (names: string[]) => Promise<Record<string, string>>): Promise<SignedIn | undefined>
  /** Throws SignedOut when the store wants a new sign-in. */
  fetchGames(ask: Ask, saved: SignedIn): Promise<{ games: LibraryGame[] } & SignedIn>
}

/** Reads JSON from the store, with the cookies of the sign-in. `visit`: only visits the page. */
export type Ask = (url: string, init?: RequestInit & { visit?: boolean }) => Promise<unknown>

export class SignedOut extends Error {}

/** A browser that keeps everything in memory. */
export interface StoreSession {
  fetch: Fetch
  cookies(domains: string[]): Promise<SavedCookie[]>
  close(): Promise<void>
}

export interface StoreBrowser {
  /** Shows the store's page. undefined when the user closed it. */
  signIn(site: StoreSite, signal: AbortSignal): Promise<SavedSignIn | undefined>
  open(store: AccountStore, cookies: SavedCookie[]): Promise<StoreSession>
}

export function parseSavedSignIn(raw: unknown): SavedSignIn | undefined {
  const { cookies, values, accountName } = asObject(raw)
  const texts = (value: unknown): boolean => typeof value === 'string'
  const ok =
    Array.isArray(cookies) &&
    asArray(cookies).every((cookie) => ['name', 'value', 'domain', 'path'].every((key) => texts(asObject(cookie)[key]))) &&
    (values === undefined || Object.values(asObject(values)).every(texts)) &&
    (accountName === undefined || texts(accountName))
  return ok ? (raw as SavedSignIn) : undefined
}

export function askWith(fetch: Fetch, system: System = realSystem, signal?: AbortSignal): Ask {
  return async (url, { visit, ...init } = {}) => {
    try {
      if (visit) return void (await fetch(url, { ...init, signal: AbortSignal.timeout(20_000), credentials: 'include' }))
      return await fetchJson({ ...system, fetch }, url, { attempts: 2, timeoutMs: 20_000, init: { ...init, credentials: 'include', signal } })
    } catch (error) {
      if (error instanceof HttpStatusError && error.status === 401) throw new SignedOut()
      throw error
    }
  }
}

export interface StoreAccountOptions {
  site: StoreSite
  file: SecretFile<SavedSignIn>
  browser: StoreBrowser
  system?: System
}

/** The user's sign-in at one store. */
export class StoreAccount {
  private controller = new AbortController()
  private signingIn = false

  constructor(private readonly options: StoreAccountOptions) {}

  async getStatus(): Promise<AuthStatus> {
    const saved = await this.options.file.read()
    if (saved === undefined) return { connection: 'disconnected' }
    if (saved === 'unreadable') return { connection: 'expired' }
    return { connection: saved.expired ? 'expired' : 'connected', ...(saved.accountName && { accountName: saved.accountName }) }
  }

  /** `note`: nothing changed, and why. */
  async connect(): Promise<Result> {
    const { site, file, browser } = this.options
    if (this.signingIn) return { ok: false, error: `The sign-in window of ${site.name} is already open.` }
    this.signingIn = true
    const { signal } = this.controller
    try {
      // First, so that nobody signs in only to be told that it cannot be kept.
      await file.assertCanEncrypt()
      const saved = await browser.signIn(site, signal)
      if (!saved || signal.aborted) return { ok: true, note: `The ${site.name} window was closed before the sign-in was done, so nothing changed.` }
      await file.save(saved, file.version)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `Could not sign in to ${site.name}. ${describeError(error)}` }
    } finally {
      this.signingIn = false
    }
  }

  /** null without a sign-in. */
  async fetchGames(): Promise<LibraryGame[] | null> {
    const { site, file, browser, system } = this.options
    const saved = await file.read()
    if (saved === undefined) return null
    const again = `Your ${site.name} sign-in has ended. Sign in again in Settings to update these games.`
    if (saved === 'unreadable') throw new Error(again)
    const { version } = file
    const { signal } = this.controller
    const session = await browser.open(site.store, saved.cookies)
    try {
      const { games, values = saved.values, accountName = saved.accountName } = await site.fetchGames(askWith(session.fetch, system, signal), saved)
      // Stores hand out new cookies along the way, and stop taking the old ones.
      const cookies = await session.cookies(site.cookieDomains)
      await file.save({ cookies, ...(values && { values }), ...(accountName && { accountName }) }, version)
      return games
    } catch (error) {
      if (signal.aborted) throw new SecretChanged()
      if (!(error instanceof SignedOut)) throw error
      await file.save({ ...saved, expired: true }, version).catch((failure: unknown) => {
        if (failure instanceof SecretChanged) throw failure
      })
      throw new Error(again)
    } finally {
      await session.close().catch(() => undefined)
    }
  }

  /** Closes an open sign-in window too. The caller clears the cached library. */
  async disconnect(): Promise<Result> {
    this.stop()
    try {
      await this.options.file.delete()
      return { ok: true }
    } catch {
      return { ok: false, error: `The saved ${this.options.site.name} sign-in could not be deleted. Close the app and try again.` }
    }
  }

  async close(): Promise<void> {
    this.stop()
    await this.options.file.flush()
  }

  private stop(): void {
    this.controller.abort(new SecretChanged())
    this.controller = new AbortController()
  }
}
