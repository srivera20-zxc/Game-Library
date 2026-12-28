import type { Result } from '../shared/types'

export interface AuthStatus {
  /** expired: Steam no longer accepts the saved key, or it cannot be read on this PC. */
  connection: 'connected' | 'disconnected' | 'expired'
  /** Display name only. */
  accountName?: string
}

/**
 * Owns the Steam Web API key. No other store needs one.
 * Error text reaches the interface, so it must never contain the key, URLs or account ids.
 */
export interface SteamKeyController {
  /** Read after every sync and key change. Must answer from local state, without a network call. */
  getStatus(): Promise<AuthStatus>
  /** The key has already been checked for shape. */
  setKey(key: string): Promise<Result>
  /** Deletes the key. The caller clears the cached library. */
  disconnect(): Promise<Result>
  /** Waits for saves. */
  close(): Promise<void>
}

/** The user's sign-in at a store other than Steam. Same rules for error text. */
export interface StoreAccountController {
  getStatus(): Promise<AuthStatus>
  /** Shows the store's own page. `note`: nothing changed, and why. */
  connect(): Promise<Result>
  /** Deletes the sign-in. The caller clears the cached library. */
  disconnect(): Promise<Result>
  close(): Promise<void>
}
