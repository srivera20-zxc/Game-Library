import { useMemo, useState, type ReactNode } from 'react'
import { wishId, type Candidate } from '../../../shared/deals'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { FEW_GAMES, recommend, tasteOf } from '../recommend'
import { useFound } from '../useFound'
import type { Run } from '../useLibrary'
import { DealCard, type CardActions } from './DealCards'
import { State } from './States'

interface Props {
  api: Pick<LibraryApi, 'findCandidates' | 'changeWishlist'>
  snapshot: LibrarySnapshot
  now: number
  run: Run
  actions: CardActions
  waiting: ReactNode
  failed: (why: string, retry: () => void) => ReactNode
  /** Above the cards: how old they are, and what the amounts are. */
  head: (found: { at: number; old?: string }) => ReactNode
  source: ReactNode
}

/** Deals that fit what the user plays. */
export function Recommended({ api, snapshot, now, run, actions, waiting, failed, head, source }: Props) {
  const { found, retry } = useFound<Candidate[]>('candidates', () => api.findCandidates())
  /** Put aside while this shows, so that each keeps its place with an Undo. */
  const [aside, setAside] = useState<ReadonlySet<string>>(new Set())
  const { games, userData, settings } = snapshot
  const passed = snapshot.wishlist?.passed ?? []
  const passedKey = passed.map(({ id }) => id).join()
  // Counts whole days, so the cards do not move while the user looks.
  const today = Math.floor(now / 86_400_000) * 86_400_000
  const picks = useMemo(
    () => (found?.ok ? recommend(found.data, { snapshot: { games, userData, settings }, have: actions.have, wishes: actions.wishes, passed: passed.filter(({ id }) => !aside.has(id)), now: today }) : []),
    [found, games, userData, settings, actions.have, passedKey, aside, today]
  )
  const few = useMemo(() => tasteOf({ games, userData }, today).liked.length < FEW_GAMES, [games, userData, today])
  const pass = (deal: Candidate) => {
    const { gameId, title, steamAppId } = deal
    setAside(new Set([...aside, wishId(deal)]))
    void run(`pass:${gameId}`, () => api.changeWishlist({ pass: { gameId, title, ...(steamAppId && { steamAppId }) } }))
  }
  if (!found) return waiting
  if (!found.ok) return failed(found.error, retry)
  if (picks.length === 0) return <State title="Nothing to recommend right now" text="No game on sale fits that you do not have. New deals come every day." />
  return (
    <>
      <p>{few ? 'Popular games on sale. Play some games, or mark favourites, and this gets closer to your taste.' : 'On sale now, picked from what you play, your favourites and your wishlist. This is worked out on this PC, and nobody gets your library.'}</p>
      {head(found)}
      <ul className="deal-grid picks" aria-label="Recommended for you">
        {picks.map(({ deal, why }) => (passed.some(({ id }) => id === wishId(deal)) ? (
          <li key={deal.gameId} className="deal passed">
            <p><strong>{deal.title}</strong> will not be recommended again.</p>
            <button type="button" className="button" autoFocus onClick={() => void run(`pass:${deal.gameId}`, () => api.changeWishlist({ unpass: wishId(deal) }))}>Undo</button>
          </li>
        ) : <DealCard key={deal.gameId} deal={deal} first={false} actions={actions} why={why} onPass={() => pass(deal)} />))}
      </ul>
      <div className="deal-end"><p>{source}</p></div>
    </>
  )
}
