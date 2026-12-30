import { useRef, useState } from 'react'
import { KEEPS, MOST_KEPT, surplusOf, type SavesState } from '../../../shared/saves'
import { backupCount, readKeep } from '../saves'
import { Icon } from './Icon'

const OTHER = 'other'
const WANTED = `Enter a whole number from 1 to ${MOST_KEPT.toLocaleString('en')}.`

/** Chosen and not in use yet: a quick choice that deletes backups, or what the user types. */
type Draft = { to: number } | { text: string }

/** How many backups of a game stay. A lower number deletes at once, so the page first says how many go. */
export function KeepSetting({ state, busy, onKeep }: { state: SavesState; busy: boolean; onKeep: (keep: number) => void }) {
  const { keep, limitGb, backups } = state
  const [draft, setDraft] = useState<Draft>()
  const [isWrong, setIsWrong] = useState(false)
  const select = useRef<HTMLSelectElement>(null)
  const isTyped = draft !== undefined && 'text' in draft
  const wanted = draft && ('text' in draft ? readKeep(draft.text) : draft.to)
  const goingWith = (to: number) => surplusOf(backups, { keep: to, limitGb })
  const going = wanted === undefined || wanted === keep ? [] : goingWith(wanted)
  const games = new Set(going.map(({ gameId }) => gameId)).size

  const close = () => {
    setDraft(undefined)
    setIsWrong(false)
    select.current?.focus()
  }
  const choose = (value: string) => {
    setIsWrong(false)
    if (value === OTHER) return setDraft({ text: keep > 0 ? String(keep) : '' })
    const to = Number(value)
    if (to !== keep && goingWith(to).length > 0) return setDraft({ to })
    setDraft(undefined)
    if (to !== keep) onKeep(to)
  }
  const save = () => {
    if (wanted === undefined) return setIsWrong(true)
    close()
    if (wanted !== keep) onKeep(wanted)
  }

  const quick = KEEPS.includes(keep) ? KEEPS : [...KEEPS.filter((one) => one > 0 && one < keep), keep, ...KEEPS.filter((one) => one === 0 || one > keep)]
  return (
    <div className="save-setting" onKeyDown={(event) => { if (draft && event.key === 'Escape') { event.preventDefault(); close() } }}>
      <div className="switch-row">
        <div><label htmlFor="saves-keep">Keep for each game</label><p>When there are more, the oldest go. The ones you keep for good do not count.</p></div>
        <select ref={select} id="saves-keep" value={draft ? ('text' in draft ? OTHER : draft.to) : keep} disabled={busy} onChange={({ target }) => choose(target.value)}>
          {quick.map((one) => <option key={one} value={one}>{one === 0 ? 'All' : one === 1 ? 'The last one' : `The last ${one.toLocaleString('en')}`}</option>)}
          <option value={OTHER}>Another number</option>
        </select>
      </div>
      {draft && (
        <form className="save-keep" onSubmit={(event) => { event.preventDefault(); save() }}>
          {isTyped && <label>Backups to keep <input autoFocus type="text" inputMode="numeric" autoComplete="off" value={draft.text} aria-invalid={isWrong || undefined} aria-describedby="saves-keep-text" onFocus={({ target }) => target.select()} onChange={({ target }) => { setDraft({ text: target.value }); setIsWrong(false) }} /></label>}
          <div id="saves-keep-text" role="status">
            {wanted === undefined ? <p className={isWrong ? 'field-error' : 'muted'}>{WANTED}</p>
              : wanted === keep ? <p className="muted">The app keeps this many now.</p>
              : going.length === 0 ? <p className="muted">This deletes no backups now.</p>
              : <p className="removals-warning"><Icon name="warning" /><span><strong>Save deletes {backupCount(going.length)} of {games === 1 ? '1 game' : `${games.toLocaleString('en')} games`} for good.</strong> They do not go to the Recycle Bin. The newest one of each game and the ones you keep for good stay.</span></p>}
          </div>
          <div className="save-buttons"><button type="button" className="button" onClick={close}>Cancel</button><button type="submit" className={`button ${going.length > 0 ? 'danger' : 'primary'}`} disabled={busy}>Save</button></div>
        </form>
      )}
    </div>
  )
}
