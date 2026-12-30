import type { AppUpdate, Game } from '../../../shared/types'
import { Icon, type IconName } from './Icon'

/** Everything beside the library has a tab of its own. */
export type Page = 'deals' | 'storage' | 'mods' | 'emulators' | 'saves' | 'overlay' | 'settings' | 'automations'

const TABS: { page?: Page; label: string; icon: IconName }[] = [
  { label: 'Library', icon: 'library' },
  { page: 'deals', label: 'Deals', icon: 'tag' },
  { page: 'storage', label: 'Storage', icon: 'drive' },
  { page: 'mods', label: 'Mods', icon: 'puzzle' },
  { page: 'emulators', label: 'Emulators', icon: 'controller' },
  { page: 'saves', label: 'Saves', icon: 'save' },
  { page: 'overlay', label: 'Overlay', icon: 'gauge' }
]

interface Props {
  /** Missing: the library. */
  page: Page | undefined
  onPage: (page: Page | undefined) => void
  /** Wishes with a good price now. */
  goodWishes: number
  /** The open games. In the library, the sidebar shows them. */
  running: Game[]
  onShow: (game: Game) => void
  version: string | undefined
  onVersion: () => void
  update: AppUpdate | undefined
  onUpdate: () => void
}

export function Tabs({ page, onPage, goodWishes, running, onShow, version, onVersion, update, onUpdate }: Props) {
  /** Automations open from Settings, where they belong: they are set up once. */
  const under = page === 'automations' ? 'settings' : page
  const tab = ({ page: target, label, icon }: (typeof TABS)[number]) => (
    <button key={label} type="button" className="tab" data-view aria-current={under === target ? 'page' : undefined} onClick={() => (page !== target || target === 'mods' || target === 'saves') && onPage(target)}>
      <Icon name={icon} />{label}
      {target === 'deals' && goodWishes > 0 && <span className="count-badge" title="On your wishlist with a good price" aria-label={`${goodWishes} on your wishlist with a good price`}>{goodWishes}</span>}
    </button>
  )
  const [game] = running
  return (
    <nav className="tabs" aria-label="Main">
      {TABS.map(tab)}
      <span className="toolbar-gap" />
      {page && game && (
        <button type="button" className="tab-running" title={`${game.title} is running. Show it in the library`} onClick={() => onShow(game)}>
          <span className="tab-running-title">{game.title}</span>{running.length > 1 && <span>+{running.length - 1}</span>}
        </button>
      )}
      {update && (
        <button type="button" className="tab tab-update" title={`Version ${update.version} is available`} onClick={onUpdate}>
          <Icon name="installed" />{update.progress === undefined ? <span>Update<span className="tab-more"> available</span></span> : `Updating ${Math.round(update.progress * 100)}%`}
        </button>
      )}
      {tab({ page: 'settings', label: 'Settings', icon: 'settings' })}
      {version && <button type="button" className="nav-count nav-version" aria-label={`Version ${version}, see what changed`} title="See what changed" onClick={onVersion}>v{version}</button>}
    </nav>
  )
}
