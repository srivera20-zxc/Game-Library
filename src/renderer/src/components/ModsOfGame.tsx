import { useEffect, useRef, useState, type ReactNode } from 'react'
import { blockText, isRefusal, type FoundMod, type IfChanged, type ModChange, type ModLink, type OpenMods, type OwnMod, type PickedMod } from '../../../shared/mods'
import type { Picks } from '../../../shared/fomod'
import type { Game, LibrarySnapshot, Result } from '../../../shared/types'
import type { NexusState } from '../../../shared/nexus'
import { formatSize, modCount } from '../format'
import { rowsOf } from '../saves'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Dialog, NameDialog } from './Dialog'
import { Icon } from './Icon'
import { AddMod, ChangedFiles } from './ModDialogs'
import { Fomod } from './Fomod'
import { NexusBrowser, useNexusPlace } from './Nexus'
import { FindSource, NexusDownloads, UpdateMod } from './NexusParts'
import { sizeLine, type ModsApi } from './Mods'
import { Menu, type MenuItem } from './Popup'
import { State } from './States'

interface Props {
  api: ModsApi
  snapshot: LibrarySnapshot
  gameId: string
  onBack: () => void
  onShow: (game: Game) => void
  onSettings: () => void
  pending: ReadonlySet<string>
  run: Run
  now: number
  /** A question about a link from the browser. */
  offer: ReactNode
  start: GameTab
}
export type GameTab = 'own' | 'nexus'

type Asking =
  | { kind: 'add'; picked: PickedMod; setup?: PickedMod; picks?: Picks }
  | { kind: 'choose'; picked: PickedMod; picks?: Picks }
  | { kind: 'update' | 'source'; mod: OwnMod }
  | { kind: 'remove'; mod: OwnMod }
  | { kind: 'changed'; change: ModChange; files: string[] }
  | { kind: 'set' | 'forget' }

const FEW = 8

export function ModsOfGame({ api, snapshot, gameId, onBack, onShow, onSettings, pending, run, now, offer, start }: Props) {
  const game = snapshot.games.find(({ id }) => id === gameId)
  const open = snapshot.mods?.open?.gameId === gameId ? snapshot.mods.open : undefined
  const work = snapshot.mods?.work?.gameId === gameId ? snapshot.mods.work : undefined
  const [asking, setAsking] = useState<Asking>()
  const [failed, setFailed] = useState<string>()
  const [tab, setTab] = useState<GameTab>(start)
  const nexus = snapshot.nexus
  const place = useNexusPlace()
  const back = useRef<HTMLButtonElement>(null)
  const look = useRef(() => {
    api.checkMods(gameId).then((result) => setFailed(result.ok ? undefined : result.error), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => {
    back.current?.focus({ focusVisible: false })
    look.current()
    // To offer a backup before a mod goes in.
    void api.checkSaves(gameId).catch(() => undefined)
    if (nexus) void api.checkNexusUpdates(gameId, false).catch(() => undefined)
    // The user can change mods in Steam and come back.
    window.addEventListener('focus', look.current)
    return () => window.removeEventListener('focus', look.current)
  }, [])
  const title = game?.title ?? open?.title ?? 'Mods'
  const busy = pending.has('mods') || pending.has('pickMod') || work !== undefined
  const close = () => setAsking(undefined)
  const saves = snapshot.saves && rowsOf(snapshot.saves).find((row) => row.game.id === gameId)

  /** Asks first when something else has changed files. */
  const change = (wanted: ModChange, ifChanged?: IfChanged) => run('mods', async (): Promise<Result> => {
    const answer = await api.changeMods(gameId, wanted, ifChanged)
    if (answer.ok || !answer.changed) return answer
    setAsking({ kind: 'changed', change: wanted, files: answer.changed })
    return { ok: true }
  })
  const pick = () => void run('pickMod', async () => {
    const answer = await api.pickMod(gameId)
    if (answer.ok) show(answer.picked)
    return answer
  })
  const show = (picked: PickedMod | undefined) => { if (picked) setAsking({ kind: picked.fomod ? 'choose' : 'add', picked }) }
  const drop = () => { close(); void api.dropMod().catch(() => undefined) }
  const showPage = (modId: number) => { place.open(modId); setTab('nexus') }
  const follow = (link: ModLink) => void run('modLink', () => api.openModLink(gameId, link))
  const own = open?.own ?? []
  const on = own.filter((mod) => mod.on).length
  const linked = own.filter((mod) => mod.nexus).length
  const canAdd = open !== undefined && !open.block && !open.stuck && game?.installed === true
  const more: MenuItem[] = [
    ...(open?.folder ? [{ label: 'Open the folder of the game', icon: 'folder' as const, onSelect: () => follow({ to: 'folder' }) }] : []),
    ...(own.length > 0 ? [
      { label: 'Kept files', icon: 'drive' as const, onSelect: () => follow({ to: 'kept' }) },
      { label: 'Save what is on as a set', icon: 'plus' as const, onSelect: () => setAsking({ kind: 'set' }) }
    ] : []),
    ...(on > 0 ? [{ label: 'Turn all off', icon: 'power' as const, onSelect: () => void change({ do: 'allOff' }) }] : []),
    ...(nexus && linked > 0 ? [{ label: 'Look for newer versions', icon: 'sync' as const, onSelect: () => void run('nexusUpdates', () => api.checkNexusUpdates(gameId, true)) }] : []),
    ...(game ? [{ label: 'Show in library', icon: 'library' as const, onSelect: () => onShow(game) }] : []),
    ...(!game?.installed && open ? [{ label: 'Remove these mods from the app', icon: 'trash' as const, onSelect: () => setAsking({ kind: 'forget' }) }] : [])
  ]

  const updates = nexus ? own.filter(({ id }) => nexus.updates[id]).length : 0
  const browses = tab === 'nexus' && nexus !== undefined && !isRefusal(open?.block)

  return (
    <main className="settings deals mods">
      <div className="deals-head">
        <div className="mod-title">
          <button ref={back} type="button" className="icon-button" aria-label="Back to all games" title="Back to all games" onClick={onBack}><Icon name="chevron" className="left" /></button>
          {game && <Cover game={game} titled={false} />}
          <div><h1 title={title}>{title}</h1><p className="muted">{own.length === 0 ? 'Mods' : `${on} of ${modCount(own.length)} on`}</p></div>
          <span className="toolbar-gap" />
          {game?.store === 'steam' && <button type="button" className="button" title="Opens the Workshop of this game in Steam" onClick={() => follow({ to: 'workshop' })}>Workshop<Icon name="open" /></button>}
          {canAdd && <button type="button" className="button primary" disabled={busy} onClick={pick}><Icon name="plus" />{pending.has('pickMod') ? 'Reading the file' : 'Add a mod'}</button>}
          {more.length > 0 && <Menu label="More" items={more} />}
        </div>
        {nexus && open && !isRefusal(open.block) && (
          <div className="deal-tabs" role="group" aria-label="What to show">
            <button type="button" aria-pressed={!browses} onClick={() => setTab('own')}><Icon name="puzzle" />Your mods{updates > 0 && <span className="count-badge" aria-label={`${updates} with a newer version`}>{updates}</span>}</button>
            <button type="button" aria-pressed={browses} onClick={() => (browses ? place.open(undefined) : setTab('nexus'))}><Icon name="installed" />Nexus Mods</button>
          </div>
        )}
      </div>
      <div className="deals-body">
        {offer}
        {nexus && <NexusDownloads {...{ api, nexus, gameId, pending, run, onSettings }} onPicked={show} />}
        {browses ? <NexusBrowser {...{ api, nexus, gameId, title, place, pending, run, now, onSettings }} own={own} canAdd={canAdd} />
          : failed && !open ? <State alert title="This did not work" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current() }}>Try again</button></State>
          : !open || (open.looking && !open.folder && !open.block) ? <State title="Looking for mods" text="The app also checks if this game has an anti-cheat." />
          : <OpenGame nexus={nexus} onAsk={(kind, mod) => setAsking({ kind, mod })} onPage={showPage} onForget={(mod) => void run('nexusLink', () => api.changeNexus({ do: 'link', gameId, mod: mod.id }), `${mod.name} is no longer linked to Nexus Mods.`)} open={open} online={game?.modes?.some((mode) => mode === 'multiplayer' || mode === 'coop') === true} canAdd={canAdd} busy={busy} onAdd={pick} onRetry={() => look.current()} onChange={(wanted) => void change(wanted)} onRemove={(mod) => setAsking({ kind: 'remove', mod })} onFollow={follow} />}
      </div>
      {work && <div className="mod-work" role="status"><p>Changing files <span className="muted">{work.done} of {work.total}</span></p><progress max={work.total} value={work.done} /></div>}
      {asking?.kind === 'choose' && <Fomod {...{ api, pending, run }} picked={asking.picked} picks={asking.picks} onClose={drop} onDone={(picked, picks) => setAsking({ kind: 'add', picked, setup: asking.picked, picks })} />}
      {asking?.kind === 'update' && nexus?.updates[asking.mod.id] && <UpdateMod {...{ api, gameId, run }} mod={asking.mod} update={nexus.updates[asking.mod.id]!} premium={nexus.account === 'premium'} onClose={close} />}
      {asking?.kind === 'source' && <FindSource {...{ api, gameId, pending, run }} mod={asking.mod} onClose={close} />}
      {asking?.kind === 'add' && <AddMod onBack={asking.setup && (() => setAsking({ kind: 'choose', picked: asking.setup!, picks: asking.picks }))} api={api} gameId={gameId} title={title} picked={asking.picked} saves={saves && saves.game.places.some(({ on, files }) => on && files > 0) ? saves.standing : undefined} pending={pending} run={run} onClose={(isAdded) => { if (isAdded) close(); else drop() }} />}
      {asking?.kind === 'changed' && <ChangedFiles files={asking.files} onChoose={(how) => { close(); void change(asking.change, how) }} onClose={close} />}
      {asking?.kind === 'remove' && (
        <Dialog danger title={`Remove ${asking.mod.name}?`} confirm="Remove" onClose={close} onConfirm={() => { close(); void change({ do: 'remove', id: asking.mod.id }) }}>
          <p>{asking.mod.on ? 'Its files leave the game, and the files that it replaced come back. ' : ''}The app’s own copy of the mod goes to the Recycle Bin.</p>
        </Dialog>
      )}
      {asking?.kind === 'forget' && (
        <Dialog danger title="Remove these mods from the app?" confirm="Remove" onClose={close} onConfirm={() => { close(); void change({ do: 'forget' }).then((ok) => { if (ok) onBack() }) }}>
          <p>The app’s copies of these mods, and all files that it kept for {title}, go to the Recycle Bin.</p>
        </Dialog>
      )}
      {asking?.kind === 'set' && (
        <NameDialog title="Save as a set" confirm="Save" onClose={close} check={checkSetName} onSubmit={(name) => { close(); void change({ do: 'saveSet', name }) }}>
          <p>A set remembers which mods are on and in which order, so that you can switch between sets. A set with the same name is replaced.</p>
        </NameDialog>
      )}
    </main>
  )
}

const checkSetName = (text: string) => {
  const name = text.replace(/\s+/g, ' ').trim()
  return name && name.length <= 80 ? { ok: true as const, name } : { ok: false as const, error: 'Names need 1 to 80 characters.' }
}

interface NexusActions {
  nexus: NexusState | undefined
  onAsk: (kind: 'update' | 'source', mod: OwnMod) => void
  onPage: (modId: number) => void
  onForget: (mod: OwnMod) => void
}

interface OpenProps extends NexusActions {
  open: OpenMods
  online: boolean
  canAdd: boolean
  busy: boolean
  onAdd: () => void
  onRetry: () => void
  onChange: (change: ModChange) => void
  onRemove: (mod: OwnMod) => void
  onFollow: (link: ModLink) => void
}

function OpenGame({ open, online, canAdd, busy, onAdd, onRetry, onChange, onRemove, onFollow, ...links }: OpenProps) {
  const { block, own, found, sets, manager, stuck } = open
  const changed = own.reduce((sum, mod) => sum + (mod.changed ?? 0), 0)
  const locked = busy || stuck !== undefined
  const set = sets.find(({ current }) => current)
  const move = (at: number, by: number) => {
    const ids = own.map(({ id }) => id)
    ;[ids[at], ids[at + by]] = [ids[at + by]!, ids[at]!]
    onChange({ do: 'order', ids })
  }
  const places = [...new Set(found.map(({ from }) => from))]
  const [blockTitle, blockWords] = block ? blockText(block) : []
  return (
    <>
      {block && (
        <div className="mod-block" role="status">
          <Icon name={isRefusal(block) ? 'shield' : 'warning'} />
          <div><h2>{blockTitle}</h2><p>{blockWords}</p>{isRefusal(block) && own.some((mod) => mod.on) && <p>You can still turn off and remove the mods that are on.</p>}</div>
          {!isRefusal(block) && <button type="button" className="button" disabled={open.looking} onClick={onRetry}>Look again</button>}
        </div>
      )}
      {stuck && (
        <div className="mod-block" role="alert">
          <Icon name="warning" />
          <div><h2>A change is not finished</h2><p>{stuck}</p></div>
          <button type="button" className="button primary" disabled={busy || open.looking} onClick={onRetry}>Try again</button>
        </div>
      )}
      {changed > 0 && !stuck && !block && (
        <div className="mod-block" role="status">
          <Icon name="warning" />
          <div><h2>{changed === 1 ? '1 file of your mods has changed' : `${changed} files of your mods have changed`}</h2><p>An update of the game or another app did this. The mods may not work until you put their files back.</p></div>
          <button type="button" className="button primary" disabled={locked} onClick={() => onChange({ do: 'repair' })}>Put back</button>
        </div>
      )}
      {!block && online && <p className="old">You can also play this game online. Mods can get your account banned there, so turn them off first.</p>}
      {!block && manager && <p className="old">{manager} also puts mods into this game. Use only one app for the same mod, or they undo each other’s work.</p>}

      {(own.length > 0 || !block) && (
        <section>
          <div className="mod-head">
            <h2>Your mods {own.length > 0 && <span className="muted">{own.length}</span>}</h2>
            {sets.length > 0 && (
              <select aria-label="Set of mods" disabled={locked} value={set?.id ?? ''} onChange={({ target }) => { if (target.value) onChange({ do: 'useSet', id: target.value }) }}>
                {!set && <option value="">Choose a set</option>}
                {sets.map(({ id, name, on }) => <option key={id} value={id}>{name} ({on} on)</option>)}
              </select>
            )}
            {set && <button type="button" className="icon-button" aria-label={`Delete the set ${set.name}`} title="Delete this set. Its mods stay." disabled={locked} onClick={() => onChange({ do: 'deleteSet', id: set.id })}><Icon name="trash" /></button>}
          </div>
          {own.length > 1 && <p className="muted mod-hint">If two mods have the same file, the lower one in this list wins.</p>}
          {own.length === 0
            ? <div className="mod-empty"><p>Find a mod under Nexus Mods, or add one here that you have as a .zip, .7z or .rar file. The app shows what goes where before it changes anything, and keeps every file that a mod replaces.</p>{canAdd && <button type="button" className="button" disabled={busy} onClick={onAdd}><Icon name="plus" />Choose a file</button>}</div>
            : <ol className="mod-list">{own.map((mod, at) => <ModRow key={mod.id} {...links} onGoBack={() => onChange({ do: 'goBack', id: mod.id })} mod={mod} first={at === 0} last={at === own.length - 1} locked={locked} blocked={block !== undefined} onSwitch={(on) => onChange({ do: 'switch', id: mod.id, on })} onMove={(by) => move(at, by)} onRemove={() => onRemove(mod)} />)}</ol>}
        </section>
      )}
      {places.map((from) => <FoundMods key={from} from={from} mods={found.filter((mod) => mod.from === from)} onFollow={onFollow} />)}
    </>
  )
}

interface RowProps extends NexusActions {
  onGoBack: () => void
  mod: OwnMod
  first: boolean
  last: boolean
  locked: boolean
  /** Mods can only be turned off and removed here. */
  blocked: boolean
  onSwitch: (on: boolean) => void
  onMove: (by: number) => void
  onRemove: () => void
}

function ModRow({ mod, first, last, locked, blocked, onSwitch, onMove, onRemove, onGoBack, nexus, onAsk, onPage, onForget }: RowProps) {
  const update = nexus?.updates[mod.id]
  const page = mod.nexus
  const more: MenuItem[] = [
    ...(nexus && page ? [{ label: 'Show its page', icon: 'info' as const, onSelect: () => onPage(page.modId) }] : []),
    ...(mod.before && !blocked ? [{ label: mod.before.version ? `Go back to version ${mod.before.version}` : 'Go back to the version before', icon: 'undo' as const, onSelect: onGoBack }] : []),
    ...(nexus && !blocked ? [{ label: page ? 'Choose another page' : 'Find it on Nexus Mods', icon: 'search' as const, onSelect: () => onAsk('source', mod) }] : []),
    ...(nexus && page ? [{ label: 'Forget where it came from', icon: 'close' as const, onSelect: () => onForget(mod) }] : [])
  ]
  const active = mod.shares.filter(({ on }) => on && mod.on)
  return (
    <li data-off={mod.on ? undefined : true}>
      <input type="checkbox" role="switch" aria-label={`Use ${mod.name}`} checked={mod.on} disabled={locked || (blocked && !mod.on)} onChange={({ target }) => onSwitch(target.checked)} />
      <div className="mod-words">
        <span className="deal-title" title={mod.file}>{mod.name}</span>
        <span className="muted">{mod.version && `Version ${mod.version}, `}{sizeLine(mod.files, mod.bytes)}, in {mod.into || 'the folder of the game'}</span>
        {active.map(({ name, files, wins }) => <span key={name} className="mod-share" data-wins={wins || undefined}><Icon name={wins ? 'check' : 'layers'} />{files === 1 ? '1 file is' : `${files} files are`} also in {name}. {wins ? 'This mod wins.' : `${name} wins.`}</span>)}
        {mod.changed && <span className="mod-share"><Icon name="warning" />{mod.changed === 1 ? '1 file has' : `${mod.changed} files have`} changed</span>}
      </div>
      {update && !blocked && <button type="button" className="button mod-update" disabled={locked} title={`${mod.name} has a newer version`} onClick={() => onAsk('update', mod)}><Icon name="arrow" className="up" />{update.version ? `Update to ${update.version}` : 'Update'}</button>}
      {!(first && last) && (
        <span className="mod-order">
          <button type="button" className="icon-button" aria-label={`Move ${mod.name} up`} title="Up" disabled={locked || blocked || first} onClick={() => onMove(-1)}><Icon name="arrow" className="up" /></button>
          <button type="button" className="icon-button" aria-label={`Move ${mod.name} down`} title="Down" disabled={locked || blocked || last} onClick={() => onMove(1)}><Icon name="arrow" /></button>
        </span>
      )}
      {more.length > 0 && !locked && <Menu label={`More for ${mod.name}`} items={more} />}
      <button type="button" className="icon-button" aria-label={`Remove ${mod.name}`} title="Remove" disabled={locked} onClick={onRemove}><Icon name="trash" /></button>
    </li>
  )
}

function FoundMods({ from, mods, onFollow }: { from: string; mods: FoundMod[]; onFollow: (link: ModLink) => void }) {
  const [all, setAll] = useState(false)
  const isWorkshop = mods[0]!.item !== undefined
  return (
    <section>
      <h2>{isWorkshop ? 'Steam Workshop' : from} <span className="muted">{mods.length}</span></h2>
      <p className="muted mod-hint">{isWorkshop ? 'Steam downloads and updates these. To remove one, open its page in Steam and unsubscribe.' : 'You or another app put these in this folder of the game. Game Library only shows them.'}</p>
      <ul className="mod-found">
        {(all ? mods : mods.slice(0, FEW)).map(({ id, name, item, bytes, off }) => (
          <li key={id}>
            <span className="deal-title" title={name}>{name}</span>
            {off && <span className="badge">Off</span>}
            {bytes !== undefined && <span className="muted">{formatSize(bytes)}</span>}
            {item && <button type="button" className="icon-button" aria-label={`Open ${name} in Steam`} title="Open its page in Steam" onClick={() => onFollow({ to: 'item', item })}><Icon name="open" /></button>}
          </li>
        ))}
      </ul>
      {mods.length > FEW && <button type="button" className="link mod-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${mods.length}`}</button>}
    </section>
  )
}
