/** What a game controller sends, without the page. Where the focus goes is in controller-focus.ts. */

export type Direction = 'up' | 'down' | 'left' | 'right'
/** Named as on an Xbox controller. */
export type PadButton = 'a' | 'b' | 'x' | 'y' | 'menu' | 'lb' | 'rb'
export type PadInput = Direction | PadButton

/** Places in the "standard" mapping of the Gamepad API, which puts every known controller in the same order. */
const PLACES: [PadInput, number][] = [['a', 0], ['b', 1], ['x', 2], ['y', 3], ['lb', 4], ['rb', 5], ['menu', 9], ['up', 12], ['down', 13], ['left', 14], ['right', 15]]
const DIRECTIONS = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } as const
export const keyOf = (to: Direction): string => DIRECTIONS[to]
export const isDirection = (input: PadInput): input is Direction => input in DIRECTIONS

export type Pad = Pick<Gamepad, 'id' | 'connected' | 'mapping' | 'axes'> & { buttons: readonly { pressed: boolean }[] }
const isUsable = (pad: Pad | null): pad is Pad => pad?.connected === true && pad.mapping === 'standard'
export const usablePad = (pads: readonly (Pad | null)[]): Pad | undefined => pads.find(isUsable) ?? undefined

/** How far a stick has to go to count, and to go on counting. The gap keeps a stick at the edge from flickering. */
const LEAN = { start: 0.55, stay: 0.35 }
const REST = 0.2
/** A stick this far off is held. Below it, a worn one can lie at rest. */
const OFF = 0.3

function leanOf(x: number, y: number, last: Direction | undefined): Direction | undefined {
  const far: Record<Direction, number> = { up: -y, down: y, left: -x, right: x }
  if (last && far[last] > LEAN.stay) return last
  const to: Direction = Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up'
  return far[to] > LEAN.start ? to : undefined
}

export interface PadState {
  down: ReadonlySet<PadInput>
  lean: Direction | undefined
  /** The right stick, from -1 to 1. */
  scroll: number
  /** The controller that is used. A program can add one of its own that nobody holds. */
  id: string | undefined
  /** Everything that is held, triggers and sticks too, as one number. 0 when nothing is. */
  held: number
}

/** All controllers as one, since Steam can show the same one twice. `lean`: from the last time. */
export function readPads(pads: readonly (Pad | null)[], lean?: Direction): PadState {
  const down = new Set<PadInput>()
  const state: PadState = { down, lean: undefined, scroll: 0, id: undefined, held: 0 }
  for (const pad of pads) {
    if (!isUsable(pad)) continue
    for (const [input, place] of PLACES) if (pad.buttons[place]?.pressed) down.add(input)
    const [x = 0, y = 0, rightX = 0, rightY = 0] = pad.axes
    state.lean ??= leanOf(x, y, lean)
    const size = Math.max(0, Math.abs(rightY) - REST) / (1 - REST)
    if (size > Math.abs(state.scroll)) state.scroll = Math.sign(rightY) * size ** 2
    let bits = 0
    for (let at = 0; at < pad.buttons.length; at++) if (pad.buttons[at]!.pressed) bits |= 1 << at
    ;[x, y, rightX, rightY].forEach((value, at) => { if (Math.abs(value) > OFF) bits |= (value > 0 ? 1 : 2) << (20 + at * 2) })
    if (bits === 0) continue
    state.id ??= pad.id
    state.held = (state.held * 31 + bits) | 0 || 1
  }
  if (state.lean) down.add(state.lean)
  return state
}

export interface Press {
  input: PadInput
  repeat: boolean
  /** Its key was faster and has done it already. */
  done?: true
}

/** What is down in the first moments may still be from the game that the user left. */
const SETTLE_MS = 150
/** How long to wait for the next step while a direction is held. */
const repeatAfter = (steps: number): number => (steps === 0 ? 400 : steps < 8 ? 110 : 55)
/** One press comes from the browser and through Steam. How much earlier the key can be, and how much later. */
const EARLY_MS = 100
const LATE_MS = 250
/** What Steam's own layout for the desktop sends. */
const STEAM: Record<PadInput, string> = { ...DIRECTIONS, a: 'Enter', b: ' ', x: 'PageUp', y: 'PageDown', menu: 'Escape', lb: 'Control', rb: 'Alt' }
const STEAM_KEYS = new Set([...Object.values(STEAM), 'Tab'])
/** The ones that do the same here as the button. */
const SAME = new Set<PadInput>(['up', 'down', 'left', 'right', 'a'])
/** How long a key or the mouse waits for the controller, before it takes over. */
const WAIT_MS = 120

/** Turns what is held into presses. */
export class Presses {
  private readonly held = new Map<PadInput, { next: number; steps: number }>()
  private deafUntil = 0
  private state = 0
  private touchedAt = -Infinity
  private readonly keys = new Map<string, number>()

  /** For when the window gets the focus. Whatever is held now does nothing until it is let go. */
  settle(now: number): void {
    this.held.clear()
    this.deafUntil = now + SETTLE_MS
  }

  /** `state`: everything held, as a number. */
  step(down: ReadonlySet<PadInput>, now: number, state = down.size): Press[] {
    if (state !== this.state) [this.state, this.touchedAt] = [state, now]
    for (const input of this.held.keys()) if (!down.has(input)) this.held.delete(input)
    const presses: Press[] = []
    for (const input of down) {
      const hold = this.held.get(input)
      if (!hold) {
        const deaf = now < this.deafUntil
        this.held.set(input, { next: deaf || !isDirection(input) ? Infinity : now + repeatAfter(0), steps: 0 })
        const done = SAME.has(input) && now - (this.keys.get(STEAM[input]) ?? -Infinity) < EARLY_MS
        if (!deaf) presses.push({ input, repeat: false, ...(done && { done }) })
      } else if (now >= hold.next) {
        hold.next = now + repeatAfter(++hold.steps)
        presses.push({ input, repeat: true })
      }
    }
    return presses
  }

  /** Whether a key is the same press once more. Steam turns a controller into keys on the desktop, and other programs still see the controller. */
  isEcho(key: string, now: number): boolean {
    // A held direction can repeat its key.
    if (STEAM_KEYS.has(key) && (now - this.touchedAt < LATE_MS || [...this.held.keys()].some((input) => isDirection(input) && STEAM[input] === key))) return true
    this.keys.set(key, now)
    return false
  }

  /** Whether somebody holds the controller right now. The mouse can move with it. */
  isBusy(now: number): boolean {
    return this.state !== 0 || now - this.touchedAt < LATE_MS
  }
}

/** Decides when a key or the mouse takes over from the controller. A trembling mouse does not, and neither does what Steam sends. */
export class Takeover {
  private at: number | undefined
  private from = -Infinity
  private way = 0

  key(now: number): void {
    this.at ??= now + WAIT_MS
  }

  /** Whether the mouse was moved on purpose. */
  mouse(x: number, y: number, now: number): boolean {
    if (now - this.from > 500) [this.from, this.way] = [now, 0]
    this.way += Math.hypot(x, y)
    return this.way > 24
  }

  /** The controller is in use after all. */
  cancel(): void {
    this.at = undefined
    this.from = -Infinity
  }

  isDue(now: number): boolean {
    return this.at !== undefined && now >= this.at
  }
}

export type Box = Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>

/** The place of the nearest box in a direction, or -1. `reach`: how far to the side it may be. 0 means that it has to be straight ahead. */
export function nearest(from: Box, boxes: readonly Box[], to: Direction, reach = Infinity): number {
  const flat = to === 'left' || to === 'right'
  const sign = to === 'right' || to === 'down' ? 1 : -1
  /** Along the direction, growing with it, and across. */
  const turn = ({ left, top, right, bottom }: Box) => {
    const [start, end, low, high] = flat ? [left, right, top, bottom] : [top, bottom, left, right]
    return { near: sign > 0 ? start : -end, far: sign > 0 ? end : -start, low, high }
  }
  const own = turn(from)
  let best = -1
  let least = Infinity
  // Up and down, the next line comes first, even if nothing in it is straight ahead.
  boxes.forEach((box, at) => {
    const { near, far, low, high } = turn(box)
    const middle = (own.near + own.far) / 2
    if (near < middle || (near + far) / 2 <= middle + 1) return
    const aside = Math.max(0, low - own.high, own.low - high)
    // What lies aside and not wholly further on is more beside than ahead.
    if (aside > reach || (aside > 0 && near < own.far - 1)) return
    const score = Math.max(0, near - own.far) + aside * (flat ? 2.5 : 0.3) + Math.abs(low + high - own.low - own.high) * 0.025
    if (score < least) [best, least] = [at, score]
  })
  return best
}

/** The place of the box nearest to another one, whatever the direction, or -1. */
export function closest(from: Box, boxes: readonly Box[]): number {
  const far = boxes.map((box) => Math.hypot(box.left + box.right - from.left - from.right, box.top + box.bottom - from.top - from.bottom))
  return far.indexOf(Math.min(...far))
}

export type PadFamily = 'xbox' | 'playstation'
/** `move`: the D-pad. `sides`: only its left and right. `scroll`: the right stick. */
export type HintKey = PadButton | 'move' | 'sides' | 'scroll'
export type Hint = [buttons: HintKey[], does: string]
/** 054c is the number of Sony. */
export const padFamily = (id: string): PadFamily => (/054c|playstation|dualshock|dualsense/i.test(id) ? 'playstation' : 'xbox')
