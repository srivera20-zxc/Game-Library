import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { KEEPS, LIMITS, MOST_KEPT, type SavesState } from '../../../shared/saves'
import { backupCount, formatBytes, lossOf, readKeep, type Loss } from '../saves'
import { Icon } from './Icon'

const OTHER = 'other'
const WANTED = `Enter a whole number from 1 to ${MOST_KEPT.toLocaleString('en')}.`

/** Chosen and not in use yet: a quick choice that deletes backups, or what the user types. */
type Draft = { to: number } | { text: string }

/** How many backups of a game stay. A lower number deletes at once, so the page first says how many go. */
export function KeepSetting({ state, busy, onKeep }: { state: SavesState; busy: boolean; onKeep: (keep: number) => void }) {
  const { keep } = state
  const [draft, setDraft] = useState<Draft>()
  const [isWrong, setIsWrong] = useState(false)
  const select = useRef<HTMLSelectElement>(null)
  const isTyped = draft !== undefined && 'text' in draft
  const wanted = draft && ('text' in draft ? readKeep(draft.text) : draft.to)
  const loss = wanted === undefined || wanted === keep ? undefined : lossOf(state, { keep: wanted })

  const close = () => {
    setDraft(undefined)
    setIsWrong(false)
    select.current?.focus()
  }
  const choose = (value: string) => {
    setIsWrong(false)
    if (value === OTHER) return setDraft({ text: keep > 0 ? String(keep) : '' })
    const to = Number(value)
    if (to !== keep && lossOf(state, { keep: to }).backups > 0) return setDraft({ to })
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
    <DraftSetting id="saves-keep" label="Keep for each game" about="When there are more, the oldest go. The ones you keep for good do not count." value={draft ? ('text' in draft ? OTHER : draft.to) : keep} options={[...quick.map((one) => [one, one === 0 ? 'All' : one === 1 ? 'The last one' : `The last ${one.toLocaleString('en')}`] as const), [OTHER, 'Another number']]} select={select} busy={busy} isOpen={draft !== undefined} loss={loss} onChoose={choose} onClose={close} onSave={save}
      field={isTyped && <label>Backups to keep <input autoFocus type="text" inputMode="numeric" autoComplete="off" value={draft.text} aria-invalid={isWrong || undefined} aria-describedby="saves-keep-text" onFocus={({ target }) => target.select()} onChange={({ target }) => { setDraft({ text: target.value }); setIsWrong(false) }} /></label>}
      instead={wanted === undefined ? <p className={isWrong ? 'field-error' : 'muted'}>{WANTED}</p> : wanted === keep && <p className="muted">The app keeps this many now.</p>} />
  )
}

/** The space for all backups. A lower limit deletes at once, so the page first says how many go. */
export function LimitSetting({ state, busy, onLimit }: { state: SavesState; busy: boolean; onLimit: (limitGb: number) => void }) {
  const { limitGb, bytes } = state
  const [draft, setDraft] = useState<number>()
  const select = useRef<HTMLSelectElement>(null)
  const loss = draft === undefined ? undefined : lossOf(state, { limitGb: draft })

  const close = () => {
    setDraft(undefined)
    select.current?.focus()
  }
  const choose = (value: string) => {
    const to = Number(value)
    const isLower = to > 0 && (limitGb === 0 || to < limitGb)
    if (isLower && lossOf(state, { limitGb: to }).backups > 0) return setDraft(to)
    setDraft(undefined)
    if (to !== limitGb) onLimit(to)
  }
  const save = () => {
    close()
    if (draft !== undefined) onLimit(draft)
  }

  return (
    <DraftSetting id="saves-limit" label="Space for all backups" about={`They take ${formatBytes(bytes)} now. Above the limit, the oldest go, but never the last one of a game.`} value={draft ?? limitGb} options={LIMITS.map((one) => [one, one === 0 ? 'No limit' : `Up to ${one} GB`])} select={select} busy={busy} isOpen={draft !== undefined} loss={loss} onChoose={choose} onClose={close} onSave={save}
      more={loss?.isOver && ` They take ${formatBytes(loss.bytesLeft)}, which is still more than ${draft} GB.`} />
  )
}

interface DraftSettingProps {
  id: string
  label: string
  about: string
  value: string | number
  options: readonly (readonly [value: string | number, text: string])[]
  select: RefObject<HTMLSelectElement | null>
  busy: boolean
  /** A choice waits for Save. */
  isOpen: boolean
  loss: Loss | undefined
  field?: ReactNode
  /** In place of what Save deletes. */
  instead?: ReactNode
  /** After what stays. */
  more?: ReactNode
  onChoose: (value: string) => void
  onClose: () => void
  onSave: () => void
}

/** A choice that can delete backups: what Save deletes, with Cancel and Save. */
function DraftSetting({ id, label, about, value, options, select, busy, isOpen, loss, field, instead, more, onChoose, onClose, onSave }: DraftSettingProps) {
  const { backups = 0, games = 0 } = loss ?? {}
  return (
    <div className="save-setting" onKeyDown={(event) => { if (isOpen && event.key === 'Escape') { event.preventDefault(); onClose() } }}>
      <div className="switch-row">
        <div><label htmlFor={id}>{label}</label><p>{about}</p></div>
        <select ref={select} id={id} value={value} disabled={busy} onChange={({ target }) => onChoose(target.value)}>{options.map(([one, text]) => <option key={one} value={one}>{text}</option>)}</select>
      </div>
      {isOpen && (
        <form className="save-keep" onSubmit={(event) => { event.preventDefault(); onSave() }}>
          {field}
          <div id={`${id}-text`} role="status">
            {instead || (backups === 0 ? <p className="muted">This deletes no backups now.</p>
              : <p className="removals-warning"><Icon name="warning" /><span><strong>Save deletes {backupCount(backups)} of {games === 1 ? '1 game' : `${games.toLocaleString('en')} games`} for good.</strong> They do not go to the Recycle Bin. The newest one of each game and the ones you keep for good stay.{more}</span></p>)}
          </div>
          <div className="save-buttons"><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" className={`button ${backups > 0 ? 'danger' : 'primary'}`} disabled={busy}>Save</button></div>
        </form>
      )}
    </div>
  )
}
