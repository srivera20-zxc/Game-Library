import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { isDirection, padFamily, Presses, readPads, Takeover, usablePad, type Hint, type PadButton, type PadFamily, type Press } from '../controller'
import { activate, back, catchUp, favourite, hints, isLost, marks, move, openMenu, scrollBy, search, show, turn, unmark } from '../controller-focus'
import { PadIcon } from './PadIcon'
import { MenuList, type Anchor, type MenuItem } from './Popup'

/** Pixels in a second, with the stick all the way. */
const SCROLL_SPEED = 2400
/** What the app itself moves is back in place by then. */
const LOST_MS = 120

interface Shown {
  family: PadFamily
  list: Hint[]
  /** Things that get the icon of their button. */
  marked: [PadButton, HTMLElement][]
}

/** After the first read, Chromium starts again by itself whenever the page comes into view, also behind a game. The last listener that goes ends it. */
const quiet = () => {
  if (document.hidden) return
  window.addEventListener('gamepadconnected', quiet)
  window.removeEventListener('gamepadconnected', quiet)
}

const isSame = (a: Shown, b: Shown) =>
  a.family === b.family && JSON.stringify(a.list) === JSON.stringify(b.list) && a.marked.length === b.marked.length && a.marked.every(([button, on], at) => button === b.marked[at]![0] && on === b.marked[at]![1])

/**
 * Listens to the controller while this window is in front.
 * Chromium reads controllers 250 times a second as long as a page listens for one, also behind a game, so without the focus nothing here listens.
 */
function followController(onHints: (shown: Shown | undefined) => void, onChoose: (select: HTMLSelectElement) => void): () => void {
  const presses = new Presses()
  const takeover = new Takeover()
  const { dataset } = document.documentElement
  let listening: AbortController | undefined
  let frame = 0
  let at = 0
  let lean: ReturnType<typeof readPads>['lean']
  /** The controller was used last, not the mouse or the keyboard. */
  let inUse = false
  let family: PadFamily | undefined
  let lostAt: number | undefined
  let scrolling = false
  let shown: Shown | undefined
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
      shown = undefined
      onHints(undefined)
    }
  }
  const act = ({ input, repeat, done }: Press) => {
    takeover.cancel()
    if (!inUse) {
      if (repeat) return
      const marked = document.activeElement?.matches(':focus-visible')
      use(true)
      // Nobody can see yet what these would be for.
      if (!marked && (isDirection(input) || input === 'a' || input === 'x' || input === 'menu')) return
    }
    stale = true
    if (done) return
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
      const next: Shown = { family: family ?? padFamily(pad.id), list: hints(), marked: marks() }
      if (!shown || !isSame(shown, next)) onHints(shown = next)
    }
    const state = readPads(pads, lean)
    lean = state.lean
    if (state.id !== undefined && padFamily(state.id) !== family) {
      family = padFamily(state.id)
      stale = true
    }
    presses.step(state.down, now, state.held).forEach(act)
    if (inUse && takeover.isDue(now)) {
      takeover.cancel()
      if (!presses.isBusy(now)) use(false)
    }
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
    const now = performance.now()
    // Steam's key can also be a moment faster than the controller.
    if (!presses.isEcho(event.key, now)) return takeover.key(now)
    event.preventDefault()
    event.stopImmediatePropagation()
  }, options)
  const onMouse = ({ type, movementX, movementY }: MouseEvent) => {
    // Steam moves the mouse with a stick, and clicks with a trigger.
    if (!inUse || presses.isBusy(performance.now())) return
    if (type === 'mousemove' && !takeover.mouse(movementX, movementY, performance.now())) return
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

  return (
    <>
      {shown && (
        <div className="pad-hints" aria-hidden="true">
          {shown.list.map(([buttons, does]) => <span key={does}>{buttons.map((button) => <PadIcon key={button} button={button} family={shown.family} />)}{does}</span>)}
        </div>
      )}
      {/* From here, so that the rest of the app draws nothing more while no controller is in use. */}
      {shown?.marked.map(([button, on]) => createPortal(<PadIcon button={button} family={shown.family} />, on, button))}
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
