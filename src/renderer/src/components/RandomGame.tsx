import { useEffect, useMemo, useRef, useState } from 'react'
import type { Game } from '../../../shared/types'
import { formatLastPlayed, formatPlaytime, gameCount, NOT_AVAILABLE, storeLabel } from '../format'
import { draw, REEL, reelOf } from '../random'
import { Cover } from './Cover'
import { Dialog } from './Dialog'

const SPIN_MS = 4200
/** A second click on Skip must not start the game. */
const PLAY_AFTER_MS = 500

function about(game: Game, now: number): string {
  const lastPlayed = formatLastPlayed(game, now)
  const played = formatPlaytime(game.playtimeMinutes)
  return [
    storeLabel(game),
    lastPlayed === 'Never' ? 'Never played' : played !== NOT_AVAILABLE && played !== 'Not played' && played,
    lastPlayed !== 'Never' && lastPlayed !== NOT_AVAILABLE && `Last played: ${lastPlayed}`
  ].filter(Boolean).join(' · ')
}

/** Spins the covers and stops at one. `games`: the installed games to choose from, at least one. */
export function RandomGame({ games, from, now, onPlay, onClose }: { games: Game[]; from: string; now: number; onPlay: (game: Game) => void; onClose: () => void }) {
  const ids = useMemo(() => games.map(({ id }) => id), [games])
  const byId = useMemo(() => new Map(games.map((game) => [game.id, game])), [games])
  const spin = (drawn: string[]) => {
    const next = draw(ids, drawn)
    return { ...next, reel: reelOf(ids, next.id, drawn.at(-1)) }
  }
  const [turn, setTurn] = useState(() => spin([]))
  const [landedAt, setLandedAt] = useState<number>()
  const strip = useRef<HTMLDivElement>(null)
  const moving = useRef<Animation>(undefined)
  const landed = landedAt !== undefined
  const game = byId.get(turn.id)!

  // After the dialog has opened itself, because covers that are not on show have no place to measure.
  useEffect(() => {
    const land = () => setLandedAt(performance.now())
    const covers = strip.current!.children as HTMLCollectionOf<HTMLElement>
    const shift = (at: number) => `translateX(${covers[0]!.offsetLeft - covers[at]!.offsetLeft}px)`
    const still = games.length === 1 || matchMedia('(prefers-reduced-motion: reduce)').matches
    // Fast at first, and a long slow end.
    const animation = strip.current!.animate([{ transform: shift(REEL.start) }, { transform: shift(REEL.stop) }], { duration: still ? 0 : SPIN_MS, easing: 'cubic-bezier(0.1, 0.7, 0.1, 1)', fill: 'forwards' })
    animation.onfinish = land
    moving.current = animation
    return () => animation.cancel()
  }, [turn, games])
  // Enter skips, and then plays. The dialog itself would choose its first button.
  useEffect(() => strip.current?.closest('dialog')?.querySelector<HTMLElement>('[type="submit"]')?.focus(), [])

  const confirm = () => {
    if (!landed) moving.current?.finish()
    else if (performance.now() - landedAt > PLAY_AFTER_MS) onPlay(game)
  }
  const again = () => {
    setLandedAt(undefined)
    setTurn(spin(turn.drawn))
  }
  return (
    <Dialog
      title="Random game"
      confirm={landed ? 'Play' : 'Skip'}
      aside={games.length > 1 && <button type="button" className="button" disabled={!landed} onClick={again}>Spin again</button>}
      onConfirm={confirm}
      onClose={onClose}
    >
      <div className="reel" data-landed={landed || undefined} aria-hidden="true">
        <div ref={strip} className="reel-strip">
          {turn.reel.map((id, at) => <div key={at} className="reel-cover" data-chosen={at === REEL.stop || undefined}><Cover game={byId.get(id)!} eager /></div>)}
        </div>
      </div>
      <div className="reel-result" role="status">
        {landed ? <><strong>{game.title}</strong><span>{about(game, now)}</span></> : <span>Choosing from {gameCount(games.length)} installed in {from}…</span>}
      </div>
    </Dialog>
  )
}
