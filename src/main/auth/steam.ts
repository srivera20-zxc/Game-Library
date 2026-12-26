import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Result } from '../../shared/types'
import type { AuthStatus, SteamKeyController } from '../auth-contract'
import { findSteamRoot } from '../providers/steam'
import { asArray, asObject, asText, fetchJson, HttpStatusError, readRegistry, type System } from '../providers/system'
import { parseVdf, vdfObject, vdfText } from '../providers/vdf'
import { SecretChanged, type SecretFile } from './secret-file'

const API = 'https://api.steampowered.com'

export interface SteamKey {
  method: 'key'
  key: string
  steamId: string
  /** Display name only. */
  accountName?: string
  expired?: true
}

/** Earlier versions could also save a login session, which is no longer used. */
export type SavedSteam = SteamKey | { method: 'session' }

export function parseSavedSteam(raw: unknown): SavedSteam | undefined {
  const value = asObject(raw)
  if (value.method === 'session') return { method: 'session' }
  return value.method === 'key' && typeof value.key === 'string' && isSteamId(value.steamId) ? (raw as SteamKey) : undefined
}

function isSteamId(value: unknown): value is string {
  return typeof value === 'string' && /^7656\d{13}$/.test(value)
}

/**
 * Takes only the account id and login time from Steam's list of accounts on this PC.
 * Older Steam versions mark the latest account with MostRecent. Newer ones keep only the times.
 */
export function parseMostRecentSteamId(text: string): string | undefined {
  const users = Object.entries(vdfObject(parseVdf(text).users)).flatMap(([id, value]) => {
    const user = vdfObject(value)
    return isSteamId(id) ? [{ id, marked: vdfText(user.mostrecent) === '1', time: Number(vdfText(user.timestamp) ?? 0) }] : []
  })
  const marked = users.find((user) => user.marked)
  if (marked) return marked.id
  const latest = users.filter(({ time }) => time > 0).sort((a, b) => b.time - a.time)[0]
  return latest?.id
}

/** Steam keeps the short id of the account that is signed in now, or 0. */
export function steamIdFromActiveUser(value: string | undefined): string | undefined {
  const account = value && /^0x[0-9a-f]{1,8}$/i.test(value) ? BigInt(value) : 0n
  return account > 0n ? String(76561197960265728n + account) : undefined
}

export interface SteamAccountOptions {
  file: SecretFile<SavedSteam>
  system: System
  /** Skips the registry lookup. */
  steamPath?: string
}

type SteamAccess = Pick<SteamKey, 'steamId' | 'key'>

const KEY_REJECTED = 'Steam no longer accepts your key. Add a new key to update your library.'

export class SteamAccount implements SteamKeyController {
  private readonly file: SecretFile<SavedSteam>
  private controller = new AbortController()
  private readonly running = new Set<Promise<unknown>>()

  constructor(private readonly options: SteamAccountOptions) {
    this.file = options.file
  }

  async getStatus(): Promise<AuthStatus> {
    const saved = await this.read()
    if (saved === undefined) return { connection: 'disconnected' }
    if (saved === 'unreadable') return { connection: 'expired' }
    const { accountName, expired } = saved
    return { connection: expired ? 'expired' : 'connected', ...(accountName && { accountName }) }
  }

  /** The GetOwnedGames response, or null when there is no key. */
  fetchOwnedGames(): Promise<unknown> {
    return this.run(async (signal) => {
      const saved = await this.read()
      if (saved === undefined) return null
      if (saved === 'unreadable') throw new Error('Your saved Steam key could not be read. Add it again to update your library.')
      const { version } = this.file
      try {
        const games = await this.requestOwnedGames(saved, signal)
        if (saved.expired) await this.file.save({ ...saved, expired: undefined }, version)
        return games
      } catch (error) {
        if (!isRejected(error)) throw error
        // Keeps the key and account name, so the user can see which account needs a new one.
        await this.file.save({ ...saved, expired: true }, version).catch((failure: unknown) => {
          if (failure instanceof SecretChanged) throw failure
          // Memory already says expired. A restart finds out again.
        })
        throw new Error(KEY_REJECTED)
      }
    })
  }

  setKey(key: string): Promise<Result> {
    return this.run(async (signal): Promise<Result> => {
      // Checked first, so nobody waits for Steam only to be told that the key cannot be kept.
      await this.file.assertCanEncrypt()
      const steamId = await this.findLocalSteamId()
      if (!steamId) {
        return { ok: false, error: 'Your Steam account was not found on this PC. Open Steam, sign in there, then add the key again.' }
      }
      try {
        await this.requestOwnedGames({ steamId, key }, signal)
      } catch (error) {
        if (isRejected(error)) return { ok: false, error: 'Steam did not accept this key. Check it and try again.' }
        throw error
      }
      const accountName = await this.fetchName({ steamId, key }, signal)
      signal.throwIfAborted()
      try {
        await this.file.save({ method: 'key', key, steamId, ...(accountName && { accountName }) }, this.file.version)
      } catch (error) {
        // Memory changes first, so without this a key that was not stored would seem connected.
        if (!signal.aborted) await this.file.delete().catch(() => undefined)
        throw error
      }
      return { ok: true }
    })
  }

  async disconnect(): Promise<Result> {
    this.controller.abort(new SecretChanged())
    this.controller = new AbortController()
    try {
      await this.file.delete()
      return { ok: true }
    } catch {
      return { ok: false, error: 'The saved Steam key could not be deleted. Close the app and try again.' }
    }
  }

  async close(): Promise<void> {
    const settled = Promise.allSettled(this.running)
    await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, 5_000).unref())])
    await this.file.flush()
  }

  private async read(): Promise<SteamKey | 'unreadable' | undefined> {
    const saved = await this.file.read()
    if (typeof saved !== 'object') return saved
    if (saved.method === 'key') return saved
    // Its cookies are as good as a password, so they are not left on disk.
    await this.file.delete().catch(() => undefined)
    return undefined
  }

  /** Runs work that `disconnect` cancels and `close` waits for. */
  private run<R>(work: (signal: AbortSignal) => Promise<R>): Promise<R> {
    const { signal } = this.controller
    const running = work(signal).catch((error: unknown) => {
      throw signal.aborted ? new SecretChanged() : error
    })
    this.running.add(running)
    const forget = (): void => void this.running.delete(running)
    running.then(forget, forget)
    return running
  }

  private requestOwnedGames(access: SteamAccess, signal: AbortSignal): Promise<unknown> {
    const query = { steamid: access.steamId, include_appinfo: 'true', include_played_free_games: 'true', format: 'json' }
    return this.call('IPlayerService/GetOwnedGames/v1', query, access, signal, 4)
  }

  /** Only decorates the status, so failing is fine. */
  private async fetchName(access: SteamAccess, signal: AbortSignal): Promise<string | undefined> {
    try {
      const answer = await this.call('ISteamUser/GetPlayerSummaries/v2', { steamids: access.steamId }, access, signal, 1)
      return asText(asObject(asArray(asObject(asObject(answer).response).players)[0]).personaname)
    } catch {
      return undefined
    }
  }

  /** The key goes in a header, so it is never part of an address that could be logged. */
  private async call(method: string, query: Record<string, string>, { key }: SteamAccess, signal: AbortSignal, attempts: number): Promise<unknown> {
    try {
      return await fetchJson(this.options.system, `${API}/${method}/?${new URLSearchParams(query)}`, {
        attempts,
        timeoutMs: 30_000,
        init: { headers: { 'x-webapi-key': key }, redirect: 'error', signal }
      })
    } catch (error) {
      if (error instanceof HttpStatusError) throw error
      throw new Error('Steam could not be reached.')
    }
  }

  /** The account signed in to Steam now, or else the one that signed in last. */
  private async findLocalSteamId(): Promise<string | undefined> {
    const active = await readRegistry(this.options.system.run, 'HKCU\\Software\\Valve\\Steam\\ActiveProcess', 'ActiveUser').catch(() => undefined)
    const signedIn = steamIdFromActiveUser(active)
    if (signedIn) return signedIn
    try {
      const root = this.options.steamPath ?? (await findSteamRoot(this.options.system))
      return root && parseMostRecentSteamId(await readFile(join(root, 'config', 'loginusers.vdf'), 'utf8'))
    } catch {
      return undefined
    }
  }
}

function isRejected(error: unknown): boolean {
  return error instanceof HttpStatusError && (error.status === 401 || error.status === 403)
}
