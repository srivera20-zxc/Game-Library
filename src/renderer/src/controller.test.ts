import { describe, expect, it } from 'vitest'
import { closest, nearest, padFamily, Presses, readPads, Takeover, usablePad, type Box, type Pad, type PadInput } from './controller'

const pad = (pressed: number[] = [], axes = [0, 0, 0, 0], over: Partial<Pad> = {}): Pad => ({
  id: 'Xbox 360 Controller (XInput STANDARD GAMEPAD)', connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 17 }, (_, at) => ({ pressed: pressed.includes(at) })), ...over
})
const box = (left: number, top: number, width = 100, height = 30): Box => ({ left, top, right: left + width, bottom: top + height })

describe('reading a controller', () => {
  it('knows the buttons and the D-pad', () => {
    expect([...readPads([null, pad([0, 9, 14])]).down]).toEqual(['a', 'menu', 'left'])
  })
  it('takes the left stick as one direction, and lets go later than it starts', () => {
    const lean = (x: number, y: number, last?: 'right') => readPads([pad([], [x, y, 0, 0])], last).lean
    expect([lean(0.5, 0), lean(0.7, 0.6), lean(0, -0.9)]).toEqual([undefined, 'right', 'up'])
    // Still to the right, although it is further down now.
    expect([lean(0.4, 0.6, 'right'), lean(0.3, 0, 'right'), lean(0.3, 0.6, 'right')]).toEqual(['right', undefined, 'down'])
  })
  it('scrolls with the right stick, but not at rest', () => {
    expect(readPads([pad([], [0, 0, 0, 0.15])])).toMatchObject({ scroll: 0, held: 0 })
    expect(readPads([pad([], [0, 0, 0, -1])])).toMatchObject({ scroll: -1 })
    expect(readPads([pad([], [0, 0, 0.9, 0])])).toMatchObject({ scroll: 0 })
  })
  it('counts one controller that shows up twice only once, and skips one with an unknown order', () => {
    expect([...readPads([pad([0]), pad([0])]).down]).toEqual(['a'])
    expect(readPads([pad([0], undefined, { mapping: '' }), pad([0], undefined, { connected: false })]).down.size).toBe(0)
    expect(usablePad([null, pad([], undefined, { mapping: '' })])).toBeUndefined()
    // One that nobody holds does not decide which buttons are shown.
    expect(readPads([pad(), pad([0], undefined, { id: 'held' })]).id).toBe('held')
  })
  it('tells PlayStation controllers apart', () => {
    expect(padFamily('Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)')).toBe('playstation')
    expect(padFamily('Xbox 360 Controller (XInput STANDARD GAMEPAD)')).toBe('xbox')
  })
})

describe('presses', () => {
  const none = new Set<PadInput>()
  const down = (...inputs: PadInput[]) => new Set(inputs)

  it('repeats a held direction, slowly at first, and never a button', () => {
    const presses = new Presses()
    const times: number[] = []
    for (let now = 1000; now <= 2500; now += 10) for (const { input, repeat } of presses.step(down('down', 'a'), now)) {
      if (input === 'down') times.push(now - 1000)
      else expect([repeat, now]).toEqual([false, 1000])
    }
    expect(times.slice(0, 4)).toEqual([0, 400, 510, 620])
    expect(times.at(-1)! - times.at(-2)!).toBe(60)
  })
  it('steps once after a frame that took long', () => {
    const presses = new Presses()
    presses.step(down('down'), 1000)
    expect(presses.step(down('down'), 5000)).toHaveLength(1)
    expect(presses.step(down('down'), 5010)).toHaveLength(0)
  })
  it('ignores what is held when the window gets the focus, until it is let go', () => {
    const presses = new Presses()
    presses.settle(1000)
    // The browser can still give the state from before for a moment.
    expect(presses.step(none, 1001)).toEqual([])
    for (const now of [1020, 1500, 3000]) expect(presses.step(down('a', 'down'), now)).toEqual([])
    expect(presses.step(none, 3100)).toEqual([])
    expect(presses.step(down('a'), 3200)).toEqual([{ input: 'a', repeat: false }])
  })
  it('drops the key that Steam sends for the same press, whichever comes first', () => {
    const presses = new Presses()
    expect(presses.step(down('b'), 1000)).toHaveLength(1)
    expect([presses.isEcho(' ', 1008), presses.isEcho('q', 1010)]).toEqual([true, false])
    presses.step(none, 1050)
    expect([presses.isEcho(' ', 1290), presses.isEcho('Enter', 1310)]).toEqual([true, false])
    // The key did it already.
    expect(presses.step(down('a'), 1325)).toEqual([{ input: 'a', repeat: false, done: true }])
    presses.step(none, 1400)
    expect(presses.step(down('a'), 1500)).toEqual([{ input: 'a', repeat: false }])
    // B does something else than the space that Steam sends, so it still counts.
    presses.step(none, 1600)
    presses.isEcho(' ', 1900)
    expect(presses.step(down('b'), 1904)).toEqual([{ input: 'b', repeat: false }])
  })
  it('drops the repeated keys of a held direction, but no other key', () => {
    const presses = new Presses()
    presses.step(down('down'), 1000)
    expect([presses.isEcho('ArrowDown', 3000), presses.isEcho('ArrowUp', 3000), presses.isEcho('Enter', 3000)]).toEqual([true, false, false])
  })
  it('counts triggers and sticks as holding the controller', () => {
    const presses = new Presses()
    const step = (one: Pad, now: number) => { const { down, held } = readPads([one]); presses.step(down, now, held); return presses.isBusy(now) }
    expect([step(pad(), 1000), step(pad([7]), 2000), step(pad([7]), 9000), step(pad(), 9010), step(pad(), 9300)]).toEqual([false, true, true, true, false])
    // A worn stick is not quite in the middle.
    expect([step(pad([], [0.2, 0, 0, 0]), 9400), step(pad([], [0, 0, 0.5, 0]), 9500)]).toEqual([false, true])
  })
  it('leaves the keyboard alone while a button is stuck', () => {
    const presses = new Presses()
    presses.step(down('a'), 1000)
    presses.step(down('a'), 5000)
    expect(presses.isEcho('Enter', 5001)).toBe(false)
  })
})

describe('who takes over', () => {
  it('waits a moment after a key, for the controller', () => {
    const takeover = new Takeover()
    takeover.key(1000)
    expect([takeover.isDue(1050), takeover.isDue(1130)]).toEqual([false, true])
    takeover.cancel()
    expect(takeover.isDue(2000)).toBe(false)
  })
  it('ignores a mouse that trembles, not one that moves', () => {
    const takeover = new Takeover()
    for (let now = 0; now < 5000; now += 50) expect(takeover.mouse(1, 1, now)).toBe(false)
    expect([takeover.mouse(20, 0, 6000), takeover.mouse(20, 0, 6016)]).toEqual([false, true])
  })
})

describe('the nearest in a direction', () => {
  it('prefers what is straight ahead over what is closer but aside', () => {
    const boxes = [box(110, 160), box(300, 0)]
    expect(nearest(box(0, 0), boxes, 'right')).toBe(1)
    expect(nearest(box(0, 0), boxes, 'up')).toBe(-1)
    expect(nearest(box(0, 0), [box(110, 40), box(0, 40)], 'down')).toBe(1)
  })
  it('does not skip a line because its switch is at the far side', () => {
    expect(nearest(box(0, 0), [box(300, 90), box(0, 200, 700)], 'down')).toBe(0)
  })
  it('stays in its row where only the row counts', () => {
    const boxes = [box(200, 60), box(400, 5)]
    expect(nearest(box(0, 0), boxes, 'right')).toBe(0)
    expect(nearest(box(0, 0), boxes, 'right', 24)).toBe(1)
    expect(nearest(box(0, 0), [box(200, 60)], 'right', 24)).toBe(-1)
  })
  it('goes to one of several below in the middle, and into a button that lies on a wide one', () => {
    expect(nearest(box(0, 0, 300), [box(0, 40, 90), box(105, 40, 90), box(210, 40, 90)], 'down')).toBe(1)
    expect(nearest(box(0, 0, 230), [box(180, 5, 45, 20)], 'right')).toBe(0)
  })
  it('does not take what starts beside it for what is ahead', () => {
    // A wide button under two half ones.
    expect(nearest(box(0, 40, 230), [box(0, 0, 110), box(120, 0, 110)], 'right', 24)).toBe(-1)
  })
  it('finds the closest whatever the direction', () => {
    expect(closest(box(0, 0), [box(0, 500), box(120, 10), box(-300, 0)])).toBe(1)
    expect(closest(box(0, 0), [])).toBe(-1)
  })
})
