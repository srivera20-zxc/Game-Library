import { useMemo, useState } from 'react'
import type { LibrarySnapshot } from '../../../shared/types'
import { formatSize, gameCount, storeLabel } from '../format'
import { AMOUNTS, formatSpace, makeRoom, type Choice, type DriveUse, type Row } from '../storage'
import { DriveBar, GameName, RowActions, type GameActions } from './Storage'
import { State } from './States'

const GB = 1024 ** 3
const SHORT_LIST = 8

interface Props {
  rows: Row[]
  uses: DriveUse[]
  userData: LibrarySnapshot['userData']
  running: string[] | undefined
  now: number
  letter: string | undefined
  onLetter: (letter: string) => void
  actions: GameActions
}

export function MakeRoom({ rows, uses, userData, running, now, letter, onLetter, actions }: Props) {
  const [amount, setAmount] = useState<number>(50)
  const ready = uses.filter(({ drive, games }) => games > 0 && drive.total !== undefined)
  // The one with the least room is the one the user most likely came for.
  const use = ready.find(({ drive }) => drive.letter === letter) ?? [...ready].sort((a, b) => a.drive.free! - b.drive.free!)[0]
  const room = useMemo(() => use && makeRoom(rows, userData, new Set(running), use.drive.letter, amount * GB, now), [rows, userData, running, use, amount, now])
  if (!use || !room) return <State title="No games to choose from" text="Games on a connected drive show here." />
  const { picks, others, unsure, freed, reached } = room
  const { drive } = use
  return (
    <>
      <section className="room">
        <div className="room-ask">
          <div role="group" aria-label="Drive">
            <h2>Drive</h2>
            <div className="chips">{ready.map(({ drive: { letter: one, free } }) => <button key={one} type="button" aria-pressed={one === drive.letter} onClick={() => onLetter(one)}><strong>{one}:</strong> {formatSpace(free!)} free</button>)}</div>
          </div>
          <div role="group" aria-label="Space to free">
            <h2>Space to free</h2>
            <div className="chips">{AMOUNTS.map((one) => <button key={one} type="button" aria-pressed={one === amount} onClick={() => setAmount(one)}>{one} GB</button>)}</div>
          </div>
        </div>
        {picks.length > 0 && (
          <div className="room-result">
            <p role="status">{gameCount(picks.length)} to uninstall. {drive.letter}: goes from {formatSpace(drive.free!)} to <strong>{formatSpace(drive.free! + freed)} free</strong>.</p>
            <DriveBar use={after(use, picks)} soon={freed} />
          </div>
        )}
      </section>
      {picks.length === 0 ? <State title={`Nothing to suggest on ${drive.letter}:`} text="Every game here is a favourite, was played in the last 3 months, or has no date. Mark games as finished to see them here." />
        : (
          <section>
            <h2>{reached ? 'Uninstall these' : 'This is all there is to suggest'}</h2>
            {!reached && <p className="muted">These give {formatSize(freed)}, less than you want. Favourites and games from the last 3 months are left out.</p>}
            <Choices all={picks} actions={actions} />
          </section>
        )}
      {others.length > 0 && <section><h2>Or choose from these</h2><Choices all={others} actions={actions} short /></section>}
      {unsure.length > 0 && (
        <section>
          <h2>When you last played these is not known</h2>
          <p className="muted">Their stores do not say, and you did not play them since this app counts hours. You may still use them.</p>
          <Choices all={unsure} actions={actions} short />
        </section>
      )}
    </>
  )
}

/** The same drive without the games. */
function after(use: DriveUse, picks: Choice[]): DriveUse {
  return { ...use, stores: use.stores.map((one) => ({ ...one, bytes: Math.max(0, one.bytes - picks.reduce((sum, { game, bytes }) => sum + (game.store === one.store ? bytes : 0), 0)) })) }
}

function Choices({ all, actions, short = false }: { all: Choice[]; actions: GameActions; short?: boolean }) {
  const [more, setMore] = useState(false)
  const shown = short && !more ? all.slice(0, SHORT_LIST) : all
  return (
    <>
      <ul className="choices">
        {shown.map(({ game, bytes, why }) => (
          <li key={game.id}>
            <GameName game={game} onShow={actions.onShow}><span className="muted">{storeLabel(game)} · {why}</span></GameName>
            <strong className="choice-size">{formatSize(bytes)}</strong>
            <RowActions game={game} actions={actions} />
          </li>
        ))}
      </ul>
      {shown.length < all.length && <button type="button" className="button more" onClick={() => setMore(true)}>Show {all.length - shown.length} more</button>}
    </>
  )
}
