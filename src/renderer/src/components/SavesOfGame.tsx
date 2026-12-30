import { useEffect, useRef, type ReactNode } from 'react'
import { FROM_TEXT, type SaveGame, type SavePlace, type SavesChange } from '../../../shared/saves'
import type { Game, LibrarySnapshot } from '../../../shared/types'
import { backupCount, fileCount, formatBytes, inWords, problemText, type GameRow, type SaveAsking, type SavesApi } from '../saves'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Icon } from './Icon'
import { Menu, type MenuItem } from './Popup'
import { BackupRow, Standing } from './SaveParts'

interface Props {
  api: SavesApi
  snapshot: LibrarySnapshot
  rows: GameRow[]
  gameId: string
  now: number
  busy: boolean
  run: Run
  blocks: ReactNode
  working: ReactNode
  onAsk: (asking: SaveAsking) => void
  onBack: () => void
  onGame: (id: string) => void
  onShow: (game: Game) => void
}

export function SavesOfGame({ api, snapshot, rows, gameId, now, busy, run, blocks, working, onAsk, onBack, onGame, onShow }: Props) {
  const game = snapshot.games.find(({ id }) => id === gameId)
  const row = rows.find((one) => one.game.id === gameId) ?? { game: { id: gameId, title: game?.title ?? 'Saves', installed: game?.installed ?? false, on: true, places: [] } satisfies SaveGame, backups: [], standing: 'none' as const, bytes: 0 }
  const saves = row.game
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const look = () => void api.checkSaves(gameId).catch(() => undefined)
    back.current?.focus({ focusVisible: false })
    look()
    // Files can change in Explorer or a game while the app is in the back.
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [api, gameId])
  const change = (wanted: SavesChange) => void run('saves', () => api.changeSaves(wanted))
  const within = saves.within ? rows.find((one) => one.game.id === saves.within)?.game : undefined
  const canBackUp = saves.places.some(({ on, files }) => on && files > 0)
  const isXbox = saves.places.some(({ from }) => from === 'xbox')
  const hasKey = saves.places.some(({ is }) => is === 'registry')
  const canAdd = game?.installed === true || saves.places.length > 0
  const more: MenuItem[] = [
    ...(game ? [{ label: 'Show in library', icon: 'library' as const, onSelect: () => onShow(game) }] : []),
    ...(row.backups.length > 0 ? [{ label: 'Delete all its backups', icon: 'trash' as const, onSelect: () => onAsk({ kind: 'delete', backups: row.backups }) }] : [])
  ]
  const pick = (is: 'folder' | 'file') => void run('saves', () => api.pickSavePlace(gameId, is))
  return (
    <main className="settings deals mods saves">
      <div className="deals-head">
        <div className="mod-title">
          <button ref={back} type="button" className="icon-button" aria-label="Back to all games" title="Back to all games" onClick={onBack}><Icon name="chevron" className="left" /></button>
          {game && <Cover game={game} titled={false} />}
          <div><h1 title={saves.title}>{saves.title}</h1><Standing row={row} now={now} /></div>
          <span className="toolbar-gap" />
          <button type="button" className="button primary" disabled={busy || !canBackUp} onClick={() => onAsk({ kind: 'note', gameId, title: saves.title })}><Icon name="save" />Back up now</button>
          {more.length > 0 && <Menu label="More" items={more} />}
        </div>
      </div>
      <div className="deals-body">
        {blocks}
        {saves.failed && <div className="mod-block" role="status"><Icon name="warning" /><div><h2>The last backup did not work</h2><p>{saves.failed}</p></div></div>}
        {within && <div className="mod-block" role="status"><Icon name="info" className="save-calm" /><div><h2>Its saves are with those of other games</h2><p>This emulator keeps them all together, so they are backed up as one: {within.title}.</p></div><button type="button" className="button" onClick={() => onGame(within.id)}>Open</button></div>}
        {saves.online && saves.places.length === 0 && <div className="mod-block" role="status"><Icon name="info" className="save-calm" /><div><h2>There is nothing to back up</h2><p>This is an online game. Its servers keep your progress.</p></div></div>}
        {saves.shared && <p className="old">These are the saves of all {saves.shared.games} games that this emulator plays. A restore puts back all of them.</p>}
        {isXbox && <p className="old">The Xbox app ties these saves to your account and keeps them online. The app backs them up, but it cannot put them back.</p>}
        {hasKey && <p className="old">Some progress of this game is in the Windows registry. The app backs it up, but it does not write there.</p>}

        {canBackUp && (
          <div className="switch-row save-switch">
            <div><label htmlFor="save-on">Back up by itself</label><p>{snapshot.saves?.on === false ? 'Off for all games now, in Settings on the Saves page.' : 'After you close the game, if its saves changed.'}</p></div>
            <input type="checkbox" role="switch" id="save-on" checked={saves.on} disabled={busy} onChange={({ target }) => change({ do: 'game', id: gameId, on: target.checked })} />
          </div>
        )}

        <section>
          <div className="mod-head"><h2>Where its saves are {saves.places.length > 0 && <span className="muted">{saves.places.length}</span>}</h2>
            {canAdd && !saves.shared && <><button type="button" className="button" disabled={busy} onClick={() => pick('folder')}><Icon name="plus" />Add folder</button><button type="button" className="button" disabled={busy} onClick={() => pick('file')}>Add file</button><button type="button" className="button" disabled={busy} onClick={() => onAsk({ kind: 'path', game: { id: gameId, title: saves.title } })}>Enter a path</button></>}
          </div>
          {saves.places.length === 0 ? <div className="mod-empty"><p>{canAdd ? 'The app found no saves of this game. If you know where they are, add the folder or file, or enter its path.' : 'This game is not installed now.'}</p></div>
            : <ul className="mod-list">{saves.places.map((place) => <PlaceRow key={place.id} {...{ place, now, busy }} onChange={(on) => change({ do: 'place', id: gameId, place: place.id, on })} onOpen={() => void run('savesLink', () => api.openSavesLink({ to: 'place', id: gameId, place: place.id }))} onLabel={() => onAsk({ kind: 'label', gameId, place })} onDrop={() => change({ do: 'dropPlace', id: gameId, place: place.id })} />)}</ul>}
        </section>

        <section>
          <div className="mod-head"><h2>Backups {row.backups.length > 0 && <span className="muted">{row.backups.length}</span>}</h2>{row.backups.length > 0 && <span className="muted">{formatBytes(row.bytes)}</span>}</div>
          {row.backups.length === 0 ? <div className="mod-empty"><p>{canBackUp ? 'No backups yet. Make one now, or play and close the game.' : 'No backups.'}</p></div>
            : <ul className="mod-list" aria-label={backupCount(row.backups.length)}>{row.backups.map((backup) => <BackupRow key={backup.id} {...{ backup, now, busy, api, run, onAsk }} />)}</ul>}
        </section>
      </div>
      {working}
    </main>
  )
}

function PlaceRow({ place, now, busy, onChange, onOpen, onLabel, onDrop }: { place: SavePlace; now: number; busy: boolean; onChange: (on: boolean) => void; onOpen: () => void; onLabel: () => void; onDrop: () => void }) {
  const { label, path, on, from, is, files, bytes, changedAt, problem } = place
  const text = problemText(place)
  const facts = is === 'registry' ? 'Only backed up' : [fileCount(files), files > 0 && formatBytes(bytes), changedAt && `changed ${inWords(changedAt, now)}`].filter(Boolean).join(', ')
  return (
    <li data-off={on ? undefined : true}>
      <input type="checkbox" role="switch" aria-label={`Back up ${label}`} checked={on} disabled={busy} onChange={({ target }) => onChange(target.checked)} />
      <div className="mod-words">
        <span className="save-name"><span className="deal-title">{label}</span>{FROM_TEXT[from] !== label && <span className="badge">{FROM_TEXT[from]}</span>}</span>
        <span className="muted" title={path}>{path}</span>
        {text ? <span className="mod-share"><Icon name="warning" />{text}</span> : <span className="muted">{facts}</span>}
      </div>
      <Menu label={`More for ${label}`} items={[
        ...(is !== 'registry' && problem !== 'missing' ? [{ label: is === 'folder' ? 'Open the folder' : 'Show the file', icon: 'folder' as const, onSelect: onOpen }] : []),
        { label: 'Change its name', icon: 'settings' as const, onSelect: onLabel },
        ...(from === 'own' ? [{ label: 'Remove from the list', icon: 'trash' as const, onSelect: onDrop }] : [])
      ]} />
    </li>
  )
}
