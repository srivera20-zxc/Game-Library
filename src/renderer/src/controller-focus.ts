import { closest, keyOf, nearest, type Box, type Direction, type Hint, type PadButton } from './controller'

/** Moves the focus for a controller, and does what its buttons do. Uses the keys that the app already has wherever there are some. */

const CONTROLS = 'button, input, select, textarea, summary, a[href], [tabindex="0"], [data-number]'
const DOTS = '.nav-collection .menu-anchor button'
/** A controller can do nothing with these, or has a button of its own for them. */
const SKIP = `:disabled, [type="color"], [type="file"], .ov-grip, .favourite, .nav-version, ${DOTS}`
const SCROLLERS = '.tabs, .games, .sidebar-scroll, .settings, .details, .state, .genre-list, .focus-choices, .dialog-body, .popover, .menu, dialog'
/** Two things whose heights are no further apart than this are in one row. */
const ROW = 24

const isGame = (el: Element): boolean => el.hasAttribute('data-active')
const isSlider = (el: Element): el is HTMLInputElement => el.matches('[type="range"]')
const isText = (el: Element): boolean => el.matches('input:not([type="checkbox"], [type="radio"], [type="range"]), textarea')
/** After the page has taken up the last change. */
const soon = (run: () => void) => requestAnimationFrame(run)

/** What is open on top, and keeps the focus. */
export const layer = (): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>('dialog[open], .popover, .menu')].at(-1)
const scrollerOf = (el: Element) => el.closest<HTMLElement>(SCROLLERS)
/** Sideways, these are places of their own. */
const columnOf = (el: Element) => (el.closest('.tabs') ? 'tabs' : el.closest('.sidebar') ? 'sidebar' : el.closest('.details') ? 'details' : 'main')

function boxOf(el: Element): Box {
  // A tick or a choice can be small or invisible, or at the far end of its line. The words with it are what people see.
  return ((el.matches('[type="checkbox"], [type="radio"]') && el.closest('label, .switch-row')) || el).getBoundingClientRect()
}
const overlap = (a: Box, b: Box): Box => ({ left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) })
const isSeen = (box: Box) => box.right - box.left > 4 && box.bottom - box.top > 4

const controls = (within: ParentNode): HTMLElement[] => [...within.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => !el.matches(SKIP) && el.checkVisibility())

/** What has the focus, unless something else is open on top of it. */
function current(): HTMLElement | undefined {
  const el = document.activeElement
  const top = layer()
  return el instanceof HTMLElement && el !== document.body && el !== top && (!top || top.contains(el)) ? el : undefined
}

function press(el: Element, key: string, more: KeyboardEventInit = {}): void {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }))
}

function focusOn(el: HTMLElement | null | undefined): void {
  if (!el) return
  // The mark shows only for a new focus.
  if (el === document.activeElement && !el.matches(':focus-visible')) el.blur()
  el.focus({ preventScroll: true, focusVisible: true })
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}
const firstOf = (selector: string) => document.querySelector<HTMLElement>(selector)
const activeGame = () => firstOf('.games [data-active="true"]')

/** Where the focus was, for when that is gone. */
let last: { box: Box; place: string } | undefined
const PLACES = ['.details', '.games', '.settings', '.toolbar', '.sidebar', '.tabs']
function remember(el: HTMLElement): void {
  const place = PLACES.find((selector) => el.closest(selector))
  if (place && !layer()) last = { box: boxOf(el), place }
}

/** Puts the focus somewhere sensible: near where it was if that part is still there. */
function home(): void {
  const top = layer()
  if (top) return focusOn(controls(top)[0])
  const place = last && firstOf(last.place)
  const all = place ? (last!.place === '.games' ? [...place.querySelectorAll<HTMLElement>('[data-active]')] : controls(place)) : []
  focusOn(all[last ? closest(last.box, all.map(boxOf)) : -1] ?? activeGame() ?? firstOf('.nav-item[aria-current]') ?? controls(document)[0])
}

/** Whether nothing has the focus, as after a button that is now gone. */
export const isLost = (): boolean => document.activeElement === document.body || document.activeElement === null

/** Shows where the focus is. */
export function show(): void {
  const el = current()
  if (el) focusOn(el)
  else home()
}
/** Takes the mark away, for the mouse. The focus stays, so that the controller goes on from there. */
export function unmark(): void {
  const el = document.activeElement
  if (!(el instanceof HTMLElement) || el === document.body) return
  el.blur()
  el.focus({ preventScroll: true, focusVisible: false })
}

/** One step inside the games, with the keys they have. False at an edge. */
function stepInGames(game: HTMLElement, to: Direction, repeat: boolean): boolean {
  const list = game.role === 'row'
  const row = list ? game : game.parentElement!
  // The list has a row more, with the names of the columns.
  const first = list ? 2 : 1
  const inside = {
    up: Number(row.ariaRowIndex) > first,
    down: Number(row.ariaRowIndex) < Number(game.closest('.games')!.ariaRowCount),
    left: !list && game.previousElementSibling !== null,
    right: !list && game.nextElementSibling !== null
  }[to]
  if (inside) press(game, keyOf(to), { repeat })
  return inside
}

/** False at the end of a slider, where the next press moves on. */
function slide(slider: HTMLInputElement, to: Direction, repeat: boolean): boolean {
  const before = slider.value
  if (to === 'right') slider.stepUp()
  else slider.stepDown()
  if (slider.value === before) return repeat
  // The overlay page counts presses, to know what Undo takes back.
  press(slider, keyOf(to), { repeat })
  slider.dispatchEvent(new Event('input', { bubbles: true }))
  return true
}

export function move(to: Direction, repeat: boolean): void {
  const from = current()
  if (!from) return home()
  remember(from)
  const sideways = to === 'left' || to === 'right'
  if (sideways && isSlider(from) && slide(from, to, repeat)) return
  if (isGame(from) && stepInGames(from, to, repeat)) return

  const box = boxOf(from)
  const scroller = scrollerOf(from)
  const column = columnOf(from)
  const top = layer()
  const near: HTMLElement[] = []
  const rest: HTMLElement[] = []
  const beside: HTMLElement[] = []
  const boxes = new Map<HTMLElement, Box>()
  for (const el of controls(top ?? document)) {
    if (el === from || (isGame(el) && isGame(from))) continue
    const own = scrollerOf(el)
    if (own === scroller && !isGame(el)) {
      boxes.set(el, boxOf(el))
      near.push(el)
      continue
    }
    // Of other parts, only what is on screen. The games count as one, and take the focus back to the game it was on.
    const whole = isGame(el) ? overlap(el.closest('.canvas')!.getBoundingClientRect(), own!.getBoundingClientRect()) : boxOf(el)
    const seen = own ? overlap(whole, own.getBoundingClientRect()) : whole
    if (!isSeen(seen)) continue
    boxes.set(el, seen)
    ;(top || columnOf(el) === column ? rest : beside).push(el)
  }
  const pick = (all: HTMLElement[], reach?: number) => all[nearest(box, all.map((el) => boxes.get(el)!), to, reach)]
  const next = sideways ? (pick(near, ROW) ?? pick(rest, ROW)) : (pick(near) ?? pick(rest))
  // A held direction stops at the edge of a part instead of running into the next one.
  if (next && (!repeat || !isGame(from))) return focusOn(next)
  if (repeat) return
  if (sideways) return focusOn(pick(beside))
  if (column === 'tabs') return focusOn(pick(beside))
  // The toolbar goes on above the details, and the tabs above everything.
  const above = column === 'sidebar' ? undefined : pick(beside.filter((el) => ['main', 'details'].includes(columnOf(el))), 0)
  focusOn(above ?? pick(beside.filter((el) => columnOf(el) === 'tabs')))
}

/** `choose`: opens the choices of a select. The browser's own list takes only real keys. */
export function activate(choose: (select: HTMLSelectElement) => void): void {
  const el = current()
  if (!el) return home()
  remember(el)
  if (isGame(el)) {
    if (el.closest('[data-selecting]')) return press(el, ' ')
    press(el, 'Enter')
    soon(() => focusOn(firstOf('.details-main:enabled') ?? firstOf('.details button')))
  } else if (el instanceof HTMLSelectElement) choose(el)
  else if (!isText(el)) el.click()
}

/** The button that stops the steps of an automation. */
const runningSteps = () => firstOf('.auto-run[data-now] .button:enabled')

export function back(): void {
  const from = current()
  const top = layer()
  if (top) {
    if (top instanceof HTMLDialogElement) top.dispatchEvent(new Event('cancel', { cancelable: true }))
    else press(from ?? top, 'Escape')
    // The menu of a collection gives the focus to its three dots, which a controller skips.
    return void soon(() => { if (document.activeElement?.matches(DOTS)) focusOn(document.activeElement.closest('.nav-collection')!.querySelector<HTMLElement>('.nav-item')) })
  }
  // Steps that run before a game can take a while, and their panel is far from everything.
  const steps = runningSteps()
  if (steps && from !== steps) return focusOn(steps)
  const page = firstOf('.settings') !== null
  // In the search box, Escape would clear the search first.
  if (!firstOf('.settings, .details, .selection-bar') || from?.closest('.toolbar .search')) return focusOn(activeGame() ?? firstOf('.nav-item[aria-current]'))
  press(from ?? document.body, 'Escape')
  if (page) soon(() => { if (!layer() && !firstOf('.settings') && (!current() || current()!.closest('.tabs'))) focusOn(activeGame() ?? firstOf('.nav-item[aria-current]')) })
}

const starOf = (el: HTMLElement | undefined) => el && (isGame(el) ? el.querySelector<HTMLElement>('.favourite') : el.closest('.details')?.querySelector<HTMLElement>('.details-actions [aria-label="Favourite"]'))

export function favourite(): void {
  const el = current()
  if (!el || layer()) return
  remember(el)
  starOf(el)?.click()
}

export function search(): void {
  press(current() ?? document.body, 'f', { ctrlKey: true })
}

/** Opens with a right-click. */
const hasMenu = (el: Element) => isGame(el) || el.matches('[data-tab]')

export function openMenu(): void {
  const el = current()
  if (!el || layer()) return
  if (hasMenu(el)) return void el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  el.closest('.nav-collection')?.querySelector<HTMLElement>(DOTS)?.click()
}

/** The next tab, or the one before. */
function viewBeside(by: 1 | -1): HTMLElement | undefined {
  const views = [...document.querySelectorAll<HTMLElement>('.tabs [data-view]')]
  return views[views.findIndex((el) => el.ariaCurrent === 'page') + by]
}
export function turn(by: 1 | -1): void {
  if (layer()) return
  const next = viewBeside(by)
  if (!next) return
  const inside = current()?.closest('.tabs')
  next.click()
  soon(() => {
    // The overlay page can ask about unsaved changes.
    if (layer()) return
    next.scrollIntoView({ block: 'nearest' })
    const page = firstOf('.settings, .content')
    focusOn(inside ? next : (activeGame() ?? (page && controls(page).find((el) => !isText(el))) ?? next))
  })
}

const scrolled = (): HTMLElement | null | undefined => {
  const el = current() ?? layer()
  for (let part = el ? scrollerOf(el) : null; part; part = part.parentElement && scrollerOf(part.parentElement)) if (part.scrollHeight > part.clientHeight) return part
  return layer() ? undefined : firstOf('.games, .settings')
}
export function scrollBy(distance: number): void {
  const part = scrolled()
  if (part) part.scrollTop += distance
}
/** After scrolling, the next press goes on from what is on screen. */
export function catchUp(): void {
  const el = current()
  const part = el && scrollerOf(el)
  if (!part || el !== part.querySelector(':focus')) return
  const view = part.getBoundingClientRect()
  if (isSeen(overlap(boxOf(el), view))) return
  const all = isGame(el) ? [...part.querySelectorAll<HTMLElement>('[data-active]')] : controls(part)
  const seen = all.filter((one) => { const { top, bottom } = boxOf(one); return top >= view.top && bottom <= view.bottom })
  focusOn(seen[closest(boxOf(el), seen.map(boxOf))])
}

const canScroll = () => { const part = scrolled(); return part != null && part.scrollHeight > part.clientHeight + 1 }

/** What the buttons do right now. */
export function hints(): Hint[] {
  const el = current()
  const top = layer()
  const game = el !== undefined && isGame(el)
  const list: Hint[] = [[['move'], 'Move']]
  if (canScroll()) list.push([['scroll'], 'Scroll'])
  if (el && isSlider(el)) list.push([['sides'], 'Change'])
  else if (el && isText(el)) list.push([[], 'Type with a keyboard'])
  else if (el) list.push([['a'], game ? (el.closest('[data-selecting]') ? 'Select' : 'Details') : el.matches('.details-main') ? el.textContent.trim() : el.matches('select') ? 'Choose' : 'Select'])
  if (top) return [...list, [['b'], 'Close']]
  if (!game || firstOf('.details, .selection-bar')) list.push([['b'], 'Back'])
  if (game || el?.closest('.details')) list.push([['x'], 'Favourite'])
  if ((el && hasMenu(el)) || el?.closest('.nav-collection')) list.push([['menu'], 'More'])
  if (!el || !isText(el)) list.push([['y'], 'Search'])
  return [...list, [['lb', 'rb'], 'Tabs']]
}

/** The things on screen that a button works on right now, for an icon on each. */
export function marks(): [PadButton, HTMLElement][] {
  const el = current()
  const top = layer()
  const on: [PadButton, HTMLElement | null | undefined][] = top ? [['b', top.querySelector<HTMLElement>('.dialog-actions > .toolbar-gap + .button')]] : [
    ['a', el?.matches('.details-main:enabled') ? el : null],
    ['b', runningSteps() ?? (firstOf('.selection-bar') || el?.closest('.toolbar .search') ? null : firstOf('.details-close'))],
    ['x', starOf(el)],
    ['y', el && isText(el) ? null : firstOf('.settings-head .search, .toolbar .search')],
    ['lb', viewBeside(-1)],
    ['rb', viewBeside(1)]
  ]
  return on.filter((mark): mark is [PadButton, HTMLElement] => mark[1] != null)
}
