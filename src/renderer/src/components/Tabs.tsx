import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import type { AppUpdate, Game } from '../../../shared/types'
import { followDrag } from '../drag'
import { moveTab, placeAt, parseTabs, tabsToSave, type TabId } from '../tabs'
import { Icon, type IconName } from './Icon'
import { MenuList, type Anchor, type MenuItem } from './Popup'

/** Everything beside the library has a tab of its own. */
export type Page = 'deals' | 'storage' | 'mods' | 'emulators' | 'saves' | 'overlay' | 'settings' | 'automations'

const TABS: Record<TabId, { label: string; icon: IconName }> = {
  library: { label: 'Library', icon: 'library' },
  deals: { label: 'Deals', icon: 'tag' },
  storage: { label: 'Storage', icon: 'drive' },
  mods: { label: 'Mods', icon: 'puzzle' },
  emulators: { label: 'Emulators', icon: 'controller' },
  saves: { label: 'Saves', icon: 'save' },
  overlay: { label: 'Overlay', icon: 'gauge' }
}
const pageOf = (id: TabId): Page | undefined => (id === 'library' ? undefined : id)
/** A hand that shakes during a click is no drag. */
const DRAG_FROM = 6

interface Props {
  /** Missing: the library. */
  page: Page | undefined
  onPage: (page: Page | undefined) => void
  order: TabId[]
  onOrder: (order: TabId[]) => void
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

export function Tabs({ page, onPage, order, onOrder, goodWishes, running, onShow, version, onVersion, update, onUpdate }: Props) {
  /** Automations open from Settings, where they belong: they are set up once. */
  const under = page === 'automations' ? 'settings' : page
  const { bar, shown, held, drag } = useTabDrag(order, onOrder)
  const [menu, setMenu] = useState<{ id: TabId; anchor: Anchor }>()
  const button = (id: string) => bar.current?.querySelector<HTMLElement>(`[data-tab="${id}"]`)
  const move = (next: TabId[], id: TabId) => {
    onOrder(next)
    // A tab that changes its place loses the focus.
    requestAnimationFrame(() => button(id)?.focus())
  }
  const menuFor = (id: TabId): MenuItem[] => {
    const at = order.indexOf(id)
    return [
      ...(at > 0 ? [{ label: 'Move left', onSelect: () => move(moveTab(order, id, at - 1), id) }] : []),
      ...(at < order.length - 1 ? [{ label: 'Move right', onSelect: () => move(moveTab(order, id, at + 1), id) }] : []),
      ...(tabsToSave(order) ? [{ label: 'Usual order', onSelect: () => move(parseTabs(undefined), id) }] : [])
    ]
  }
  const tab = (target: Page | undefined, label: string, icon: IconName, place: number, id?: TabId) => (
    <button key={label} type="button" className={`tab ${id && id === held ? 'held' : ''}`} data-view data-tab={id} title={`${label} (Ctrl + ${place})`} aria-current={under === target ? 'page' : undefined} onClick={() => (page !== target || target === 'mods' || target === 'saves') && onPage(target)}
      onPointerDown={id && ((event) => drag(id, event))}
      onContextMenu={id && ((event) => { event.preventDefault(); setMenu({ id, anchor: event.currentTarget.getBoundingClientRect() }) })}>
      <Icon name={icon} />{label}
      {target === 'deals' && goodWishes > 0 && <span className="count-badge" title="On your wishlist with a good price" aria-label={`${goodWishes} on your wishlist with a good price`}>{goodWishes}</span>}
    </button>
  )
  const [game] = running
  return (
    <nav ref={bar} className="tabs" aria-label="Main" data-dragging={held !== undefined || undefined}>
      {shown.map((id, at) => tab(pageOf(id), TABS[id].label, TABS[id].icon, at + 1, id))}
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
      {tab('settings', 'Settings', 'settings', shown.length + 1)}
      {version && <button type="button" className="nav-count nav-version" aria-label={`Version ${version}, see what changed`} title="See what changed" onClick={onVersion}>v{version}</button>}
      {menu && <MenuList label={`${TABS[menu.id].label} tab`} items={menuFor(menu.id)} anchor={menu.anchor} onClose={(refocus) => { setMenu(undefined); if (refocus) button(menu.id)?.focus() }} />}
    </nav>
  )
}

/** A tab that is pressed and pulled goes along with the pointer, and the others make room. */
function useTabDrag(order: TabId[], onOrder: (order: TabId[]) => void) {
  const bar = useRef<HTMLElement>(null)
  const [drag, setDrag] = useState<{ id: TabId; order: TabId[]; x: number; grip: number }>()
  const tabs = () => [...bar.current!.querySelectorAll<HTMLElement>('[data-tab]')]
  // After each render, because the tab has another place of its own then.
  useLayoutEffect(() => {
    if (!drag) return
    const el = tabs().find(({ dataset }) => dataset.tab === drag.id)!
    el.style.translate = 'none'
    el.style.translate = `${drag.x - drag.grip - el.getBoundingClientRect().left}px`
    return () => void (el.style.translate = '')
  }, [drag])
  const start = (id: TabId, { button, clientX: from, currentTarget }: PointerEvent) => {
    if (button !== 0) return
    const grip = from - currentTarget.getBoundingClientRect().left
    let now = order
    let moving = false
    followDrag(({ clientX: x }) => {
      if (!moving && Math.abs(x - from) < DRAG_FROM) return
      moving = true
      const others = tabs().filter(({ dataset }) => dataset.tab !== id).map((el) => { const { left, right } = el.getBoundingClientRect(); return (left + right) / 2 })
      now = moveTab(now, id, placeAt(x, others))
      setDrag({ id, order: now, x, grip })
    }, (end) => {
      if (!moving) return
      setDrag(undefined)
      if (end) onOrder(now)
      // Letting go is no click on the tab.
      const swallow = (event: Event) => event.stopPropagation()
      window.addEventListener('click', swallow, { capture: true })
      const done = () => void setTimeout(() => window.removeEventListener('click', swallow, { capture: true }))
      // Called off with Escape, the button is still down.
      if (end) done()
      else window.addEventListener('pointerup', done, { once: true })
    })
  }
  return { bar, shown: drag?.order ?? order, held: drag?.id, drag: start }
}
