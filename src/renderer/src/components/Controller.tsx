import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { BUTTON_NAMES, isDirection, padFamily, Presses, readPads, usablePad, type Hint, type Press } from '../controller'
import { activate, back, catchUp, favourite, hints, isLost, move, openMenu, scrollBy, search, show, turn, unmark } from '../controller-focus'
import { MenuList, type Anchor, type MenuItem } from './Popup'

/** Pixels in a second, with the stick all the way. */
const SCROLL_SPEED = 2400
/** What the app itself moves is back in place by then. */
const LOST_MS = 120
/** Steam moves the mouse with the right stick, also a little after it was let go. */
const POINTING_MS = 200
/** What Steam sends for the buttons. */
const STEAM_KEYS = new Set(['Enter', ' ', 'Escape', 'Tab', 'Alt', 'PageUp', 'PageDown', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

interface Shown {
  family: ReturnType<typeof padFamily>
  list: Hint[]
}

/** After the first read, Chromium starts again by itself whenever the page comes into view, also behind a game. The last listener that goes ends it. */
const quiet = () => {
  if (document.hidden) return
  window.addEventListener('gamepadconnected', quiet)
  window.removeEventListener('gamepadconnected', quiet)
}

/**
 * Listens to the controller while this window is in front.
 * Chromium reads controllers 250 times a second as long as a page listens for one, also behind a game, so without the focus nothing here listens.
 */
function followController(onHints: (shown: Shown | undefined) => void, onChoose: (select: HTMLSelectElement) => void): () => void {
  const presses = new Presses()
  const { dataset } = document.documentElement
  let listening: AbortController | undefined
  let frame = 0
  let at = 0
  let lean: ReturnType<typeof readPads>['lean']
  /** The controller was used last, not the mouse or the keyboard. */
  let inUse = false
  let pointedAt = -Infinity
  let lostAt: number | undefined
  let scrolling = false
  let shown = ''
  let stale = false

  const use = (on: boolean) => {
    if (inUse === on) return
    inUse = on
    if (on) {
      dataset.controller = ''
      show()
      stale = true
    } else {
      delete dataset.controller
      shown = ''
      onHints(undefined)
    }
  }
  const act = ({ input, repeat }: Press) => {
    if (!inUse) {
      if (repeat) return
      use(true)
      // Nobody can see yet what these would be for.
      if (isDirection(input) || input === 'a' || input === 'x' || input === 'menu') return
    }
    stale = true
    if (isDirection(input)) return move(input, repeat)
    switch (input) {
      case 'a': return activate(onChoose)
      case 'b': return back()
      case 'x': return favourite()
      case 'y': return search()
      case 'menu': return openMenu()
      case 'lb': return turn(-1)
      case 'rb': return turn(1)
    }
  }
  /** Gives whether there is a controller. */
  const read = (): boolean => {
    const now = performance.now()
    const passed = Math.min(50, now - at)
    at = now
    const pads = navigator.getGamepads()
    const pad = usablePad(pads)
    if (!pad) return false
    // A frame after what changed it, when React has drawn that.
    if (stale && inUse) {
      stale = false
      const next: Shown = { family: padFamily(pad.id), list: hints() }
      const text = JSON.stringify(next)
      if (text !== shown) onHints(next)
      shown = text
    }
    const state = readPads(pads, lean)
    lean = state.lean
    if (state.pointing) pointedAt = now
    presses.step(state.down, now).forEach(act)
    if (state.scroll !== 0) {
      use(true)
      scrollBy((state.scroll * SCROLL_SPEED * passed) / 1000)
    } else if (scrolling) catchUp()
    scrolling = state.scroll !== 0
    if (!inUse) return true

    if (!isLost()) lostAt = undefined
    else if (now - (lostAt ??= now) > LOST_MS) {
      lostAt = undefined
      show()
    }
    return true
  }
  // A press can close all this, with the switch in Settings.
  const follow = () => { frame = read() && listening ? requestAnimationFrame(follow) : 0 }
  const start = () => {
    if (listening) return
    listening = new AbortController()
    const { signal } = listening
    presses.settle(performance.now())
    window.addEventListener('gamepadconnected', () => { frame ||= requestAnimationFrame(follow) }, { signal })
    follow()
  }
  const stop = () => {
    listening?.abort()
    listening = undefined
    cancelAnimationFrame(frame)
    frame = 0
    use(false)
  }

  // Stays when the rest goes.
  document.addEventListener('visibilitychange', quiet)
  const always = new AbortController()
  const options = { capture: true, signal: always.signal }
  window.addEventListener('focus', ({ target }) => { if (target === window) start() }, options)
  window.addEventListener('blur', ({ target }) => { if (target === window) stop() }, options)
  window.addEventListener('focusin', () => { stale = true }, options)
  window.addEventListener('keydown', (event) => {
    if (!frame || !event.isTrusted) return
    // The key can be faster than the next frame.
    read()
    if (!presses.isEcho(event.key, performance.now())) use(false)
    else if (STEAM_KEYS.has(event.key)) {
      event.preventDefault()
      event.stopImmediatePropagation()
    }
  }, options)
  const onMouse = ({ type, movementX, movementY }: MouseEvent) => {
    // The page can move under a mouse that lies still.
    if (!inUse || (type === 'mousemove' && ((movementX === 0 && movementY === 0) || performance.now() - pointedAt < POINTING_MS))) return
    use(false)
    if (type === 'mousemove') unmark()
  }
  window.addEventListener('mousemove', onMouse, options)
  window.addEventListener('mousedown', onMouse, options)
  if (document.hasFocus()) start()
  return () => {
    always.abort()
    stop()
  }
}

interface Choice {
  select: HTMLSelectElement
  anchor: Anchor
  items: MenuItem[]
}

/** Lets a controller use the app, and says what its buttons do. */
export function Controller() {
  const [shown, setShown] = useState<Shown>()
  const [choice, setChoice] = useState<Choice>()
  useEffect(() => followController(setShown, (select) => setChoice({
    select,
    anchor: select.getBoundingClientRect(),
    items: [...select.options].map(({ value, label, selected }): MenuItem => ({
      label,
      ...(selected && { icon: 'check', current: true }),
      onSelect: () => {
        select.value = value
        select.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }))
  })), [])

  const names = shown && BUTTON_NAMES[shown.family]
  return (
    <>
      {names && (
        <div className="pad-hints" aria-hidden="true">
          {shown.list.map(([buttons, does]) => <span key={does}>{buttons.map((button) => <kbd key={button}>{names[button]}</kbd>)}{does}</span>)}
        </div>
      )}
      {choice && createPortal(
        <MenuList
          label={choice.select.ariaLabel ?? choice.select.labels[0]?.textContent ?? 'Choices'}
          items={choice.items}
          anchor={choice.anchor}
          onClose={(refocus) => {
            setChoice(undefined)
            if (refocus) choice.select.focus()
          }}
        />,
        // Anything outside an open dialog cannot be used.
        choice.select.closest('dialog, .popover') ?? document.body
      )}
    </>
  )
}
