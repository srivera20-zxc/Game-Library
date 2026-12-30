import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Icon, type IconName } from './Icon'

/** Screen position the popup opens from. A pointer position is a box without a size. */
export type Anchor = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

const EDGE = 8
/** A panel with this much room below its button stays there and scrolls, instead of moving over the button. At a pointer there is no button to cover. */
const ENOUGH_ROOM = 360

function usePopup(panel: RefObject<HTMLElement | null>, anchor: Anchor, alignEnd: boolean, opener: RefObject<HTMLElement | null> | undefined, onClose: () => void, scrolls = false) {
  useLayoutEffect(() => {
    const { offsetWidth: width, offsetHeight: height, style } = panel.current!
    const lowest = window.innerHeight - EDGE - height
    const above = anchor.top - 4 - height
    const fitsBelow = anchor.bottom + 4 <= lowest || (scrolls && anchor.bottom > anchor.top && window.innerHeight - EDGE - anchor.bottom - 4 >= ENOUGH_ROOM)
    const top = fitsBelow ? anchor.bottom + 4 : above >= EDGE ? above : Math.max(EDGE, lowest)
    const left = alignEnd ? anchor.right - width : anchor.left
    style.top = `${top}px`
    // The contents of a panel can grow while it is open.
    style.setProperty('--room', `${window.innerHeight - EDGE - top}px`)
    style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - EDGE - width))}px`
  }, [panel, anchor, alignEnd, scrolls])

  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onPointer = ({ target }: Event) => {
      if (!(target instanceof Node) || !(panel.current?.contains(target) || opener?.current?.contains(target))) close.current()
    }
    // Fixed position, so scrolling what the popup belongs to would leave it behind.
    const onScroll = ({ target }: Event) => {
      if (target instanceof Node && !panel.current?.contains(target) && (!opener || target.contains(opener.current))) close.current()
    }
    const onResize = () => close.current()
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [panel, opener])
}

export interface MenuItem {
  label: string
  icon?: IconName
  /** Of several choices, the one in use. The menu starts there. */
  current?: boolean
  onSelect: () => void
}

interface MenuListProps {
  label: string
  items: MenuItem[]
  anchor: Anchor
  alignEnd?: boolean
  opener?: RefObject<HTMLElement | null>
  /** Called before an item runs, so focus is back in place if the item opens a dialog. */
  onClose: (refocus: boolean) => void
}

export function MenuList({ label, items, anchor, alignEnd = false, opener, onClose }: MenuListProps) {
  const list = useRef<HTMLDivElement>(null)
  usePopup(list, anchor, alignEnd, opener, () => onClose(false))
  useEffect(() => (list.current!.querySelector<HTMLElement>('[aria-current]') ?? list.current!.querySelector('button'))?.focus({ preventScroll: true }), [items])

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose(true)
      return
    }
    const buttons = [...list.current!.querySelectorAll('button')]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    buttons.at(next % buttons.length)?.focus()
  }

  return (
    <div ref={list} className="menu" role="menu" aria-label={label} onKeyDown={onKeyDown}>
      {items.map((item) => (
        <button key={item.label} type="button" role="menuitem" aria-current={item.current || undefined} title={item.label} onClick={() => { onClose(true); item.onSelect() }}>
          {item.icon && <Icon name={item.icon} />}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  )
}

interface OpenerProps {
  label: string
  /** What the button shows. Without it, the button is three dots with the label as its name. */
  children?: ReactNode
  className?: string
}

function useOpener() {
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<Anchor>()
  const toggle = () => setAnchor((open) => (open ? undefined : button.current!.getBoundingClientRect()))
  const close = (refocus: boolean) => {
    setAnchor(undefined)
    if (refocus) button.current?.focus()
  }
  return { button, anchor, toggle, close }
}

export function Menu({ label, items, children, className = 'icon-button' }: OpenerProps & { items: MenuItem[] }) {
  const { button, anchor, toggle, close } = useOpener()
  return (
    <span className="menu-anchor">
      <button ref={button} type="button" className={className} aria-label={children ? undefined : label} title={children ? undefined : label} aria-haspopup="menu" aria-expanded={anchor !== undefined} onClick={toggle}>
        {children ?? <Icon name="more" />}
      </button>
      {anchor && <MenuList label={label} items={items} anchor={anchor} alignEnd={!children} opener={button} onClose={close} />}
    </span>
  )
}

/** `content`: a function gets a way to close it, for a choice that ends there. */
export function Popover({ label, children, className, content, wide }: OpenerProps & { content: ReactNode | ((close: () => void) => ReactNode); wide?: boolean }) {
  const { button, anchor, toggle, close } = useOpener()
  return (
    <span className="menu-anchor">
      <button ref={button} type="button" className={className} aria-haspopup="dialog" aria-expanded={anchor !== undefined} onClick={toggle}>{children}</button>
      {anchor && <Panel label={label} wide={wide} anchor={anchor} opener={button} onClose={close}>{typeof content === 'function' ? content(() => close(true)) : content}</Panel>}
    </span>
  )
}

export function Panel({ label, wide, anchor, opener, onClose, children }: { label: string; wide: boolean | undefined; anchor: Anchor; opener: RefObject<HTMLElement | null>; onClose: (refocus: boolean) => void; children: ReactNode }) {
  const panel = useRef<HTMLDivElement>(null)
  usePopup(panel, anchor, false, opener, () => onClose(false), true)
  useEffect(() => (panel.current!.querySelector<HTMLElement>('[data-autofocus]') ?? panel.current!).focus({ preventScroll: true }), [])
  return (
    <div
      ref={panel}
      className={wide ? 'popover wide' : 'popover'}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        onClose(true)
      }}
      onBlur={(event) => {
        // Tabbing out closes it. Losing focus to nothing, as when the window goes to the back, does not.
        if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget) && event.relatedTarget !== opener.current) onClose(false)
      }}
    >
      {children}
    </div>
  )
}
