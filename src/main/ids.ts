import type { StoreId } from '../shared/types'

export const STORES: readonly StoreId[] = ['steam', 'epic', 'xbox']

export function isStoreId(value: unknown): value is StoreId {
  return typeof value === 'string' && (STORES as readonly string[]).includes(value)
}

/** Good enough for lookups. Links are built only from ids that pass the stricter checks in actions.ts. */
export function isGameId(value: unknown): value is string {
  return typeof value === 'string' && /^(steam|epic|xbox):[^\x00-\x1f]{1,200}$/.test(value)
}
