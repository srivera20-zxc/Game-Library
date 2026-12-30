import { useEffect } from 'react'
import { KIND_TEXT, type Backup, type SavesState } from '../../../shared/saves'
import { backupCount, fileCount, formatBytes, formatWhen, rowsOf, standingText, type GameRow, type SaveAsking, type SavesApi } from '../saves'
import type { Run } from '../useLibrary'
import { Icon, type IconName } from './Icon'
import { Menu } from './Popup'

const STANDING_ICONS: Partial<Record<GameRow['standing'], IconName>> = { idle: 'check', attention: 'warning', never: 'clock', changed: 'clock' }

export function Standing({ row, now }: { row: GameRow; now: number }) {
  const icon = STANDING_ICONS[row.standing]
  const text = standingText(row, now)
  return <span className="save-standing" data-standing={row.standing} title={text}>{icon && <Icon name={icon} />}<span>{text}</span></span>
}

/** Without its file, nobody knows whether a backup in the cloud has a note. */
export const noteAction = ({ note, files }: Pick<Backup, 'note' | 'files'>): string => (files === undefined ? 'Add or change the note' : note ? 'Change the note' : 'Add a note')

interface BackupProps {
  backup: Backup
  now: number
  /** Without it, the list is of one game. */
  title?: boolean
  chosen?: boolean
  onChoose?: (on: boolean) => void
  busy: boolean
  api: SavesApi
  run: Run
  onAsk: (asking: SaveAsking) => void
  onGame?: () => void
}

export function BackupRow({ backup, now, title, chosen, onChoose, busy, api, run, onAsk, onGame }: BackupProps) {
  const { id, at, kind, note, pinned, files, bytes, missed, online, damaged } = backup
  const when = formatWhen(at, now)
  const name = title ? `${backup.title}, ${when}` : when
  const facts = [title && KIND_TEXT[kind], files !== undefined && fileCount(files), formatBytes(bytes)].filter(Boolean).join(', ')
  return (
    <li data-chosen={chosen || undefined} data-off={damaged ? true : undefined}>
      {onChoose && <input type="checkbox" aria-label={`Select the backup of ${name}`} checked={chosen} onChange={({ target }) => onChoose(target.checked)} />}
      <div className="mod-words">
        <span className="save-name"><span className="deal-title">{title ? backup.title : when}</span>{title ? <span className="muted">{when.split(', ').at(-1)}</span> : <span className="badge">{KIND_TEXT[kind]}</span>}{pinned && <span className="badge">Kept</span>}</span>
        <span className="muted" title={note}>{note && <span className="save-note">{note}</span>}{note && ' · '}{facts}</span>
        {damaged ? <span className="mod-share"><Icon name="warning" />{damaged}</span>
          : online ? <span className="mod-share save-calm"><Icon name="info" />Only in the cloud. It has to arrive here before the app can open it.</span>
          : missed ? <span className="mod-share"><Icon name="warning" />{missed === 1 ? '1 file' : fileCount(missed)} could not be read, so it is not complete.</span> : null}
      </div>
      {!damaged && <button type="button" className="button" disabled={busy} aria-label={`Restore the backup of ${name}`} onClick={() => onAsk({ kind: 'restore', backup })}>Restore</button>}
      <Menu label={`More for the backup of ${name}`} items={[
        ...(damaged ? [] : [{ label: 'Look inside', icon: 'search' as const, onSelect: () => onAsk({ kind: 'inside', backup }) }]),
        ...(damaged ? [] : [{ label: pinned ? 'Do not keep for good' : 'Keep for good', icon: 'star' as const, onSelect: () => void run('saves', () => api.changeSaves({ do: 'pin', backup: id, on: !pinned })) }]),
        ...(damaged ? [] : [{ label: noteAction(backup), icon: 'edit' as const, onSelect: () => onAsk({ kind: 'editNote', backup }) }]),
        ...(onGame ? [{ label: 'All backups of this game', icon: 'list' as const, onSelect: onGame }] : []),
        { label: 'Show the file', icon: 'folder', onSelect: () => void run('savesLink', () => api.openSavesLink({ to: 'backup', id })) },
        { label: 'Delete', icon: 'trash', onSelect: () => onAsk({ kind: 'delete', backups: [backup] }) }
      ]} />
    </li>
  )
}

interface DetailsProps {
  api: SavesApi
  state: SavesState | undefined
  gameId: string
  title: string
  now: number
  run: Run
  busy: boolean
  onAsk: (asking: SaveAsking) => void
  onPage: () => void
}

const FEW = 3

/** The saves of a game, in its details. */
export function SavesInDetails({ api, state, gameId, title, now, run, busy, onAsk, onPage }: DetailsProps) {
  useEffect(() => void api.checkSaves(gameId).catch(() => undefined), [api, gameId])
  const all = state && rowsOf(state)
  const own = all?.find(({ game }) => game.id === gameId)
  const row = own?.game.within ? all!.find(({ game }) => game.id === own.game.within) ?? own : own
  if (!row) return null
  const { game, backups, standing } = row
  return (
    <section className="save-details">
      <h3>Saves</h3>
      <Standing row={row} now={now} />
      {game.shared && <p className="muted save-small">{game.title} are for all of its games together.</p>}
      {backups.length > 0 && (
        <ul>
          {backups.slice(0, FEW).map((backup) => (
            <li key={backup.id}>
              <span className="mod-words"><span>{formatWhen(backup.at, now)}</span><span className="muted" title={backup.note}>{backup.damaged ? 'Damaged' : backup.note ?? KIND_TEXT[backup.kind]}</span></span>
              {!backup.damaged && <button type="button" className="link" aria-label={`Restore the backup of ${formatWhen(backup.at, now)}`} disabled={busy} onClick={() => onAsk({ kind: 'restore', backup })}>Restore</button>}
            </li>
          ))}
        </ul>
      )}
      <div className="save-buttons">
        {standing !== 'none' && game.places.some(({ on, files }) => on && files > 0) && <button type="button" className="button compact" disabled={busy} onClick={() => onAsk({ kind: 'note', gameId: game.id, title: game.shared ? game.title : title })}><Icon name="save" />Back up now</button>}
        <button type="button" className="button compact" onClick={onPage}>{backups.length > FEW ? `All ${backupCount(backups.length)}` : 'Open in Saves'}</button>
      </div>
    </section>
  )
}
