import { findWish, MOST_WISHES, wishId, type Wish, type WishChange } from '../../shared/deals'

export type ChangedWishlist = { ok: true; wishes: Wish[] } | { ok: false; error: string }

export function changeWishes(wishes: Wish[], change: WishChange, now: Date): ChangedWishlist {
  if ('add' in change) {
    if (findWish(wishes, change.add)) return { ok: true, wishes }
    if (wishes.length >= MOST_WISHES) return { ok: false, error: `Your wishlist is full. It holds ${MOST_WISHES} games.` }
    const { gameId, title, steamAppId, pictureUrl } = change.add
    return { ok: true, wishes: [...wishes, { id: wishId(change.add), title, gameId, ...(steamAppId && { steamAppId }), ...(pictureUrl && { pictureUrl }), addedAt: now.toISOString() }] }
  }
  if ('remove' in change) return { ok: true, wishes: wishes.filter(({ id }) => id !== change.remove) }
  if (!wishes.some(({ id }) => id === change.of)) return { ok: false, error: 'This game is no longer on your wishlist.' }
  return { ok: true, wishes: wishes.map(({ target, ...wish }) => (wish.id !== change.of ? { ...wish, ...(target && { target }) } : { ...wish, ...(change.target && { target: change.target }) })) }
}
