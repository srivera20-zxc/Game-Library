import type { Helper, News, OnEnd } from './overlay/sources'

export interface Registry {
  register(accelerator: string, run: () => void): boolean
  unregister(accelerator: string): void
}

/** The helper needs up to this long to notice a press that Windows has already told of, also on a busy PC. */
const SAME_PRESS_MS = 300

const MODIFIERS: Record<string, number> = { Alt: 1, Control: 2, Shift: 4, Super: 8 }
const NAMED: Record<string, number> = { Space: 0x20, PageUp: 0x21, PageDown: 0x22, End: 0x23, Home: 0x24, Left: 0x25, Up: 0x26, Right: 0x27, Down: 0x28, Insert: 0x2d, Delete: 0x2e, '`': 0xc0 }

/** The modifiers and Windows' number of the key, as the helper wants them. */
export function keysOf(accelerator: string): string | undefined {
  const parts = accelerator.split('+')
  const name = parts.pop()!
  const [, f] = /^F(\d+)$/.exec(name) ?? []
  const [, num] = /^num(\d)$/.exec(name) ?? []
  const key = f ? 0x6f + Number(f) : num ? 0x60 + Number(num) : /^[A-Z0-9]$/.test(name) ? name.charCodeAt(0) : NAMED[name]
  const modifiers = parts.map((part) => MODIFIERS[part])
  if (key === undefined || modifiers.includes(undefined)) return undefined
  return `${modifiers.reduce((all: number, one) => all | one!, 0)}:${key}`
}

interface Bound {
  id: number
  keys?: string
  run: () => void
  last?: { by: 'windows' | 'helper'; at: number }
}

/** Shortcuts that also work in games that switch off those of other programs. Both ways can tell of one press, and it counts once. */
export class Shortcuts implements Registry {
  private readonly bound = new Map<string, Bound>()
  private helper?: Helper
  private count = 0

  constructor(private readonly windows: Registry, private readonly watch: (onNews: (news: News) => void, onEnd: OnEnd) => Helper) {}

  register(accelerator: string, run: () => void): boolean {
    const one: Bound = { id: ++this.count, keys: keysOf(accelerator), run }
    // Keys that another program holds are not ours, so the helper does not look for them either.
    if (!this.windows.register(accelerator, () => this.press(one, 'windows'))) return false
    this.bound.set(accelerator, one)
    this.tell()
    return true
  }

  unregister(accelerator: string): void {
    this.windows.unregister(accelerator)
    this.bound.delete(accelerator)
    this.tell()
  }

  private press(one: Bound, by: 'windows' | 'helper'): void {
    const at = Date.now()
    if (one.last && one.last.by !== by && at - one.last.at < SAME_PRESS_MS) return
    one.last = { by, at }
    one.run()
  }

  private get command(): string {
    return ['keys', ...[...this.bound.values()].flatMap(({ id, keys }) => (keys ? [`${id}:${keys}`] : []))].join(' ')
  }

  private tell(): void {
    if (this.bound.size === 0) {
      void this.helper?.stop()
      this.helper = undefined
      return
    }
    // One that starts again after a crash knows nothing, so it is told with its first word.
    let told = this.helper !== undefined
    this.helper ??= this.watch((news) => {
      if (news.kind === 'watching' && !told) {
        told = true
        this.helper?.tell(this.command)
      }
      if (news.kind === 'key') for (const one of this.bound.values()) if (one.id === news.id) this.press(one, 'helper')
    }, () => { told = false })
    this.helper.tell(this.command)
  }
}
