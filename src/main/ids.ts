import type { AccountStore, SyncedStore } from '../shared/types'

export const STORES: readonly SyncedStore[] = ['steam', 'epic', 'xbox', 'gog', 'ubisoft', 'ea', 'battlenet']
export const ACCOUNT_STORES: readonly AccountStore[] = ['gog', 'ubisoft', 'ea', 'battlenet']

export function isStoreId(value: unknown): value is SyncedStore {
  return typeof value === 'string' && (STORES as readonly string[]).includes(value)
}

export const isAccountStore = (value: unknown): value is AccountStore => (ACCOUNT_STORES as readonly unknown[]).includes(value)

/** One value for every store. */
export const eachStore = <T>(make: (store: SyncedStore) => T): Record<SyncedStore, T> =>
  Object.fromEntries(STORES.map((store) => [store, make(store)])) as Record<SyncedStore, T>

/** Good enough for lookups. Links are built only from ids that pass the stricter checks in actions.ts. */
export function isGameId(value: unknown): value is string {
  return typeof value === 'string' && /^(steam|epic|xbox|gog|ubisoft|ea|battlenet|other):[^\x00-\x1f]{1,200}$/.test(value)
}
