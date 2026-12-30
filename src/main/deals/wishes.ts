import { findWish, MOST_PASSED, MOST_WISHES, wishId, type Passed, type Wish, type WishChange } from '../../shared/deals'

export type ChangedWishlist = { ok: true; wishes: Wish[] } | { ok: false; error: string }

export type PassChange = Extract<WishChange, { pass: unknown } | { unpass: unknown }>
export const isPassChange = (change: WishChange): change is PassChange => 'pass' in change || 'unpass' in change

export function changePassed(passed: Passed[], change: PassChange): Passed[] {
  const id = 'pass' in change ? wishId(change.pass) : change.unpass
  const others = passed.filter((one) => one.id !== id)
  return 'pass' in change ? [...others, { id, title: change.pass.title }].slice(-MOST_PASSED) : others
}

export function changeWishes(wishes: Wish[], change: Exclude<WishChange, PassChange>, now: Date): ChangedWishlist {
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
