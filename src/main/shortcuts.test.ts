import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import type { News } from './overlay/sources'
import { keysOf, Shortcuts } from './shortcuts'

describe('Shortcuts', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  const setUp = (free = true) => {
    const windows = { register: vi.fn((_keys: string, _run: () => void) => free), unregister: vi.fn() }
    const helper = { tell: vi.fn(), stop: vi.fn(async () => undefined) }
    const hear = {} as { news(news: News): void; end(): void }
    const watch = vi.fn((onNews: (news: News) => void, onEnd: (end: 'ended') => void) => {
      hear.news = onNews
      hear.end = () => onEnd('ended')
      return helper
    })
    return { shortcuts: new Shortcuts(windows, watch), windows, helper, hear, watch }
  }

  it('counts a press once, whichever way tells of it first', () => {
    const { shortcuts, windows, helper, hear } = setUp()
    const run = vi.fn()
    expect(shortcuts.register('Alt+9', run)).toBe(true)
    expect(helper.tell).toHaveBeenLastCalledWith('keys 1:1:57')
    const byWindows = windows.register.mock.calls[0]![1]
    byWindows()
    vi.advanceTimersByTime(30)
    hear.news({ kind: 'key', id: 1 })
    expect(run).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    hear.news({ kind: 'key', id: 1 })
    byWindows()
    expect(run).toHaveBeenCalledTimes(2)
    // In a game that blocks the other way, two quick presses are two.
    vi.advanceTimersByTime(1000)
    hear.news({ kind: 'key', id: 1 })
    vi.advanceTimersByTime(150)
    hear.news({ kind: 'key', id: 1 })
    expect(run).toHaveBeenCalledTimes(4)
  })

  it('leaves keys of other programs alone', () => {
    const { shortcuts, watch } = setUp(false)
    expect(shortcuts.register('Alt+9', vi.fn())).toBe(false)
    expect(watch).not.toHaveBeenCalled()
  })

  it('has one helper for all, tells it again after a crash, and ends it with the last shortcut', () => {
    const { shortcuts, helper, hear, watch } = setUp()
    const old = vi.fn()
    shortcuts.register('Alt+9', old)
    shortcuts.register('Control+Shift+F10', vi.fn())
    expect(watch).toHaveBeenCalledTimes(1)
    expect(helper.tell).toHaveBeenLastCalledWith('keys 1:1:57 2:6:121')
    hear.end()
    helper.tell.mockClear()
    hear.news({ kind: 'watching' })
    hear.news({ kind: 'watching' })
    expect(helper.tell.mock.calls).toEqual([['keys 1:1:57 2:6:121']])
    shortcuts.unregister('Alt+9')
    hear.news({ kind: 'key', id: 1 })
    expect(old).not.toHaveBeenCalled()
    expect(helper.stop).not.toHaveBeenCalled()
    shortcuts.unregister('Control+Shift+F10')
    expect(helper.stop).toHaveBeenCalledTimes(1)
  })

  it('knows every key that a shortcut can have', () => {
    expect(['F1', 'F24', 'Control+num5', 'Alt+`', 'Super+Alt+A', 'Control+PageDown'].map(keysOf)).toEqual(['0:112', '0:135', '2:101', '1:192', '9:65', '2:34'])
    for (const name of ['Insert', 'Delete', 'Home', 'End', 'PageUp', 'Up', 'Down', 'Left', 'Right', 'Space']) expect(keysOf(`Control+${name}`)).toMatch(/^2:\d+$/)
    expect(keysOf('Hyper+A')).toBeUndefined()
  })
})
