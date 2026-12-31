import { moveItem } from '../../shared/overlay'

/** The tabs that the user can put in another order, in their usual one. Settings stays at the right. */
export const TAB_IDS = ['library', 'deals', 'storage', 'mods', 'emulators', 'saves', 'overlay'] as const
export type TabId = (typeof TAB_IDS)[number]

const isTab = (value: unknown): value is TabId => TAB_IDS.some((id) => id === value)
const isUsual = (order: readonly TabId[]): boolean => TAB_IDS.every((id, at) => order[at] === id)

/** What was saved can be old: tabs that are gone fall out, and a new one goes behind the tab that it usually follows. */
export function parseTabs(saved: unknown): TabId[] {
  const order = Array.isArray(saved) ? [...new Set(saved.filter(isTab))] : []
  for (const [at, id] of TAB_IDS.entries()) {
    if (order.includes(id)) continue
    const before = TAB_IDS.slice(0, at).findLast((one) => order.includes(one))
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, id)
  }
  return order
}

export const moveTab = (order: TabId[], id: TabId, to: number): TabId[] => moveItem(order.map((one) => ({ id: one })), id, to).map((one) => one.id)
/** undefined: the usual order, so that tabs which come later take their usual places. */
export const tabsToSave = (order: TabId[]): TabId[] | undefined => (isUsual(order) ? undefined : order)

/** Ctrl and a digit from 1: the place of the tab that it opens, from 0. `code` is the key itself, which stays the same where the row needs Shift. AltGr counts as Ctrl and Alt. */
export function placeOfKey({ code, ctrlKey, altKey, metaKey }: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'metaKey'>): number | undefined {
  const digit = ctrlKey && !altKey && !metaKey && /^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1]
  return digit ? Number(digit) - 1 : undefined
}

/** Where a dragged tab belongs, from the middle of each other tab. */
export const placeAt = (x: number, middles: number[]): number => middles.filter((middle) => middle < x).length
