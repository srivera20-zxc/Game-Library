import type { AppUpdate, Collection, StoreStatus } from '../../../shared/types'
import { formatSince } from '../format'
import type { Counts, FixedView, View } from '../library'
import { describeRules } from '../rules'
import { Icon, type IconName } from './Icon'
import { Menu } from './Popup'

const MAIN: { kind: FixedView; label: string; icon: IconName }[] = [
  { kind: 'library', label: 'My Library', icon: 'library' },
  { kind: 'installed', label: 'Installed', icon: 'installed' },
  { kind: 'favourites', label: 'Favourites', icon: 'star' },
  { kind: 'recent', label: 'Recently played', icon: 'clock' },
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
  view: View | 'settings' | 'overlay'
  counts: Counts
  collections: Collection[]
  /** Whether the Game Pass catalogue has its place here. */
  catalogue: boolean
  /** The games in each collection, by its name. */
  members: ReadonlyMap<string, ReadonlySet<string>>
  statuses: StoreStatus[]
  now: number
  version: string | undefined
  update: AppUpdate | undefined
  onUpdate: () => void
  onView: (view: View) => void
  onSettings: () => void
  onOverlay: () => void
  onVersion: () => void
  onSync: () => void
  onAdd: () => void
  /** The user is choosing a program, or it is being looked up. */
  adding: boolean
  /** Missing when DLSS 5 Manager is not on this PC. */
  onDlssManager: (() => void) | undefined
  onCreate: (gamePass: boolean) => void
  onEdit: (collection: Collection) => void
  onRename: (collection: Collection) => void
  onDelete: (collection: Collection) => void
}

export function Sidebar({ view, counts, collections, catalogue, members, statuses, now, version, update, onUpdate, onView, onSettings, onOverlay, onVersion, onSync, onAdd, adding, onDlssManager, onCreate, onEdit, onRename, onDelete }: Props) {
  const item = (target: View, label: string, icon: IconName, count: number, hint = label) => {
    const current = typeof view !== 'string' && view.kind === target.kind && (view.kind !== 'collection' || view.name === label)
    return (
      <button type="button" className="nav-item" aria-current={current ? 'page' : undefined} onClick={() => onView(target)}>
        <Icon name={icon} />
        <span className="nav-label" title={hint}>{label}</span>
        <span className="nav-count" aria-label={`${count} games`}>{count.toLocaleString('en')}</span>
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
  const own = collections.filter(({ gamePass }) => !gamePass)
  const syncing = statuses.some((status) => status.syncing)
  const synced = statuses.flatMap((status) => status.lastSyncAt ?? []).sort().at(-1)

  return (
    <nav className="sidebar" aria-label="Library">
      <div className="sidebar-scroll">
        <ul>{MAIN.filter(({ kind }) => catalogue || kind !== 'gamepass').map(({ kind, label, icon }) => <li key={kind}>{item({ kind }, label, icon, counts[kind])}</li>)}</ul>
        {catalogue && <ul className="nav-sub" aria-label="Game Pass collections">
          {list(collections.filter(({ gamePass }) => gamePass))}
          <li>
            <button type="button" className="nav-item nav-new" title="A collection of games from the Game Pass catalogue" onClick={() => onCreate(true)}><Icon name="plus" /><span className="nav-label">New collection</span></button>
          </li>
        </ul>}
        <div className="sidebar-heading">
          <h2>Collections</h2>
          <button type="button" className="icon-button" aria-label="New collection" title="New collection" onClick={() => onCreate(false)}><Icon name="plus" /></button>
        </div>
        {own.length === 0 && <p className="sidebar-note">Group games by genre, playtime and more. They fill themselves.</p>}
        <ul>{list(own)}</ul>
        <ul className="nav-hidden">{ASIDE.map(({ kind, label, icon }) => <li key={kind}>{item({ kind }, label, icon, counts[kind])}</li>)}</ul>
      </div>
      <div className="sidebar-footer">
        {update && (
          <button type="button" className="nav-item nav-update" title={`Version ${update.version} is available`} onClick={onUpdate}>
            <Icon name="installed" />
            <span className="nav-label">{update.progress === undefined ? 'Update available' : 'Updating'}</span>
            <span className="nav-count">{update.progress === undefined ? update.version : `${Math.round(update.progress * 100)}%`}</span>
          </button>
        )}
        {onDlssManager && (
          <button type="button" className="nav-item" title="Open DLSS 5 Manager in its own window" onClick={onDlssManager}>
            <Icon name="open" />
            <span className="nav-label">DLSS 5 Manager</span>
          </button>
        )}
        <button type="button" className="nav-item" aria-current={view === 'overlay' ? 'page' : undefined} onClick={onOverlay}>
          <Icon name="gauge" />
          <span className="nav-label">Performance overlay</span>
        </button>
        <button type="button" className="nav-item" title="Add a game that is not from Steam, Epic or Xbox" disabled={adding} onClick={onAdd}>
          <Icon name="plus" />
          <span className="nav-label">{adding ? 'Adding a game' : 'Add a game'}</span>
        </button>
        <button type="button" className="nav-item" onClick={onSync} disabled={syncing}>
          <Icon name="sync" className={syncing ? 'spinning' : ''} />
          <span className="nav-label" aria-live="polite">{syncing ? 'Syncing' : 'Sync now'}</span>
          {!syncing && synced && <span className="nav-count">{formatSince(synced, now)}</span>}
        </button>
        <div className="nav-settings">
        <button type="button" className="nav-item" aria-current={view === 'settings' ? 'page' : undefined} onClick={onSettings}>
          <Icon name="settings" />
          <span className="nav-label">Settings</span>
        </button>
        {version && <button type="button" className="nav-count nav-version" aria-label={`Version ${version}, see what changed`} title="See what changed" onClick={onVersion}>v{version}</button>}
        </div>
      </div>
    </nav>
  )
}
