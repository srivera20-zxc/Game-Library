import type { Collection, Game, HdrState, StoreStatus } from '../../../shared/types'
import { formatSince } from '../format'
import type { Counts, FixedView, View } from '../library'
import { describeRules } from '../rules'
import { HdrButton } from './HdrButton'
import { Icon, type IconName } from './Icon'
import { NowRunning } from './NowRunning'
import { Menu } from './Popup'

const MAIN: { kind: FixedView; label: string; icon: IconName }[] = [
  { kind: 'library', label: 'My Library', icon: 'library' },
  { kind: 'installed', label: 'Installed', icon: 'installed' },
  { kind: 'recent', label: 'Recently played', icon: 'clock' },
  { kind: 'favourites', label: 'Favourites', icon: 'star' },
  { kind: 'finished', label: 'Finished', icon: 'flag' },
  { kind: 'gamepass', label: 'Game Pass catalogue', icon: 'catalogue' }
]

const ASIDE: typeof MAIN = [
  { kind: 'hidden', label: 'Hidden', icon: 'hidden' },
  { kind: 'extras', label: 'Tools and extras', icon: 'extras' }
]

export const viewTitle = (view: View): string =>
  view.kind === 'collection' ? view.name : [...MAIN, ...ASIDE].find((item) => item.kind === view.kind)!.label

interface Props {
  view: View
  counts: Counts
  collections: Collection[]
  /** Whether the Game Pass catalogue has its place here. */
  catalogue: boolean
  /** The games in each collection, by its name. */
  members: ReadonlyMap<string, ReadonlySet<string>>
  statuses: StoreStatus[]
  now: number
  /** The sections that the user opened or closed. */
  folds: Record<string, boolean>
  onFold: (id: string, open: boolean) => void
  onView: (view: View) => void
  /** The open games. */
  running: Game[]
  onShow: (game: Game) => void
  onClose: (game: Game, force: boolean) => void
  onSync: () => void
  onAdd: () => void
  /** The user is choosing a program, or it is being looked up. */
  adding: boolean
  /** Missing when the app cannot switch HDR. */
  hdr: HdrState | undefined
  /** HDR is being switched by hand. */
  hdrBusy: boolean
  onHdr: (on: boolean) => void
  /** Missing when DLSS 5 Manager is not on this PC. */
  onDlssManager: (() => void) | undefined
  onCreate: (gamePass: boolean) => void
  onEdit: (collection: Collection) => void
  onRename: (collection: Collection) => void
  onDelete: (collection: Collection) => void
}

export function Sidebar({ view, counts, collections, catalogue, members, statuses, now, folds, onFold, onView, running, onShow, onClose, onSync, onAdd, adding, hdr, hdrBusy, onHdr, onDlssManager, onCreate, onEdit, onRename, onDelete }: Props) {
  const isOpen = (id: string, usual = true) => folds[`side:${id}`] ?? usual
  const heading = (id: string, label: string, { count, usual = true, add }: { count: number; usual?: boolean; add?: { label: string; run: () => void } }) => {
    const open = isOpen(id, usual)
    return (
      <div className="sidebar-heading" data-empty={count === 0 || undefined}>
        <h2>
          <button type="button" aria-expanded={open} onClick={() => onFold(`side:${id}`, !open)}>
            <Icon name="chevron" className="chevron" />{label}{!open && count > 0 && <span className="nav-count">{count}</span>}
          </button>
        </h2>
        {add && <button type="button" className="icon-button" aria-label={add.label} title={add.label} onClick={add.run}><Icon name="plus" /></button>}
      </div>
    )
  }
  const item = (target: View, label: string, icon: IconName, count: number, hint = label) => {
    const current = view.kind === target.kind && (view.kind !== 'collection' || view.name === label)
    return (
      <button type="button" className="nav-item" aria-current={current ? 'page' : undefined} onClick={() => onView(target)}>
        <Icon name={icon} />
        <span className="nav-label" title={hint}>{label}</span>
        {/* A row of zeros says nothing. */}
        {count > 0 && <span className="nav-count" aria-label={`${count} games`}>{count.toLocaleString('en')}</span>}
      </button>
    )
  }
  const list = (shown: Collection[]) => shown.map((collection) => {
    const { name, automatic } = collection
    return (
      <li key={name} className="nav-collection">
        {item({ kind: 'collection', name }, name, automatic ? 'automatic' : 'folder', members.get(name)?.size ?? 0, automatic && `${name}. Updates by itself: ${describeRules(automatic)}`)}
        <Menu label={`Options for ${name}`} items={[
          { label: automatic ? 'Edit rules' : 'Add rules', onSelect: () => onEdit(collection) },
          { label: 'Rename', onSelect: () => onRename(collection) },
          { label: 'Delete', onSelect: () => onDelete(collection) }
        ]} />
      </li>
    )
  })
  const isCurrent = (target: View) => view.kind === target.kind && (view.kind !== 'collection' || (target.kind === 'collection' && view.name === target.name))
  /** Closed, a section still shows where the user is. */
  const inside = (id: string, all: Collection[]) => (isOpen(id) ? all : all.filter(({ name }) => isCurrent({ kind: 'collection', name })))
  const own = collections.filter(({ gamePass }) => !gamePass)
  const passes = collections.filter(({ gamePass }) => gamePass)
  const syncing = statuses.some((status) => status.syncing)
  const synced = statuses.flatMap((status) => status.lastSyncAt ?? []).sort().at(-1)

  return (
    <nav className="sidebar" aria-label="Library">
      <div className="sidebar-scroll">
        <ul>{MAIN.filter(({ kind }) => kind !== 'gamepass').map(({ kind, label, icon }) => <li key={kind}>{item({ kind }, label, icon, counts[kind])}</li>)}</ul>
        {catalogue && <>
          {heading('gamepass', 'Game Pass', { count: passes.length, add: { label: 'New collection from the Game Pass catalogue', run: () => onCreate(true) } })}
          <ul>
            {(isOpen('gamepass') || isCurrent({ kind: 'gamepass' })) && <li>{item({ kind: 'gamepass' }, 'Catalogue', 'catalogue', counts.gamepass, 'Game Pass catalogue')}</li>}
            {list(inside('gamepass', passes))}
          </ul>
        </>}
        {heading('collections', 'Collections', { count: own.length, add: { label: 'New collection', run: () => onCreate(false) } })}
        {own.length === 0 && isOpen('collections') && <p className="sidebar-note">Group games by genre, playtime and more.</p>}
        <ul>{list(inside('collections', own))}</ul>
        {heading('aside', 'Put away', { count: counts.hidden + counts.extras, usual: false })}
        <ul>{ASIDE.filter(({ kind }) => isOpen('aside', false) || isCurrent({ kind })).map(({ kind, label, icon }) => <li key={kind}>{item({ kind }, label, icon, counts[kind])}</li>)}</ul>
      </div>
      <div className="sidebar-footer">
        <NowRunning games={running} onShow={onShow} onClose={onClose} />
        <div className="side-actions">
          <button type="button" className="button" title="Add a game that is not from one of the stores" disabled={adding} onClick={onAdd}><Icon name="plus" />{adding ? 'Adding' : 'Add game'}</button>
          <button type="button" className="button" title={synced ? `Last sync: ${formatSince(synced, now)}` : 'Get the newest games from every store'} disabled={syncing} onClick={onSync}><Icon name="sync" className={syncing ? 'spinning' : ''} /><span aria-live="polite">{syncing ? 'Syncing' : 'Sync'}</span></button>
          {hdr && <HdrButton display={hdr.mainDisplay} busy={hdrBusy} onSwitch={onHdr} />}
        </div>
        {onDlssManager && (
          <button type="button" className="nav-item" title="Open DLSS 5 Manager in its own window" onClick={onDlssManager}>
            <Icon name="open" />
            <span className="nav-label">DLSS 5 Manager</span>
          </button>
        )}
      </div>
    </nav>
  )
}
