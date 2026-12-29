import { useRef, useState, type HTMLAttributes, type KeyboardEvent } from 'react'
import { EXAMPLE, GROUPS, METRICS, shownGroups, type GroupId, type Metric, type OverlayConfig } from '../../../shared/overlay'
import { OverlayView } from './OverlayView'

/** One of the numbers in the line, or without `metric` a whole group. */
export interface Target {
  id: GroupId
  metric?: Metric
}

const keyOf = ({ id, metric }: Target) => (metric ? `${id}-${metric}` : id)
/** The row with the setting. The number of a group that has only one is in the row of the group. */
export const rowOf = ({ id, metric }: Target) => keyOf({ id, metric: GROUPS[id].metrics.length > 1 ? metric : undefined })

/** Most numbers say what they are, but the graphics card and the processor both have a temperature. */
const nameOf = ({ id, metric }: Target) => (!metric ? `${GROUPS[id].name} group` : id === 'gpu' || id === 'cpu' ? `${GROUPS[id].label} ${METRICS[metric].name.toLowerCase()}` : METRICS[metric].name)

/** The pointer or the focus on a number also marks its setting, and the other way round. */
export const marks = (target: Target, onNear: (target?: Target) => void) => ({
  onPointerEnter: () => onNear(target), onPointerLeave: () => onNear(), onFocus: () => onNear(target), onBlur: () => onNear()
})

const MARK_MS = 2400

/** Brings the setting of a number into view, and marks both. */
export function goTo(target: Target, preview: HTMLElement) {
  const row = document.querySelector<HTMLElement>(`[data-row="${rowOf(target)}"]`)!
  // The whole group when there is room, because its colour is in the first row.
  reveal(row, row.querySelector<HTMLElement>('.ov-group-name, .check input')!, preview, row.closest('.ov-groups > li')!, preview.querySelector(`[data-number="${keyOf(target)}"]`))
}

/** Brings a setting into view below the preview, puts the focus on it, and marks it and its number for a moment. `around`: shown too when there is room. */
export function reveal(row: HTMLElement, control: HTMLElement, preview: HTMLElement, around: Element = row, number?: Element | null) {
  const page = row.closest('.settings')!
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const { top } = page.getBoundingClientRect()
  const bottom = top + page.clientHeight
  /** What the preview, and the bar above it, cover once they stick to the top. */
  const covered = parseFloat(getComputedStyle(preview).top) + preview.offsetHeight
  const group = around.getBoundingClientRect()
  const box = group.height < bottom - top - covered ? group : row.getBoundingClientRect()
  const isInView = box.top >= preview.getBoundingClientRect().bottom && box.bottom <= bottom
  const middle = (top + covered + bottom) / 2
  // Also when it is in view, to end a scroll that is still on its way to another one.
  page.scrollTo({ top: page.scrollTop + (isInView ? 0 : (box.top + box.bottom) / 2 - middle), behavior: still ? 'instant' : 'smooth' })
  control.focus({ preventScroll: true })

  for (const old of document.getAnimations()) if (old.id === 'ov-mark') old.cancel()
  for (const marked of [row, number]) {
    marked?.animate([{ opacity: 1, offset: 0 }, { opacity: 1, offset: still ? 1 : 0.6 }], { id: 'ov-mark', duration: MARK_MS, pseudoElement: '::after' })
  }
}

/** The preview of the line. Each title and number in it leads to its setting. */
export function OverlayLine({ config, near, onNear, onPick }: { config: OverlayConfig; near: Target | undefined; onNear: (target?: Target) => void; onPick: (target: Target) => void }) {
  const [last, setLast] = useState<string>()
  const pressed = useRef(false)
  const keys = shownGroups(config.groups, EXAMPLE).flatMap(({ id, show }) => [...(GROUPS[id].label ? [id] : []), ...show.map((metric) => keyOf({ id, metric }))])
  const tabStop = last !== undefined && keys.includes(last) ? last : keys[0]

  const press = (target: Target): HTMLAttributes<HTMLSpanElement> => {
    const key = keyOf(target)
    const label = `${nameOf(target)}: go to its setting`
    const { onFocus, ...marking } = marks(target, onNear)
    return {
      ...marking, role: 'button', tabIndex: key === tabStop ? 0 : -1, title: label, 'aria-label': label,
      onFocus: () => { setLast(key); onFocus() },
      onClick: () => onPick(target),
      // On the way up, as a held key would go on in the setting that gets the focus.
      onKeyUp: ({ key: up }) => {
        if (pressed.current && (up === 'Enter' || up === ' ')) onPick(target)
        pressed.current = false
      },
      ...{ 'data-number': key, 'data-near': (near?.id === target.id && (!near.metric || near.metric === target.metric)) || undefined }
    }
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return
    const at = keys.indexOf(tabStop!)
    const next = { ArrowRight: at + 1, ArrowDown: at + 1, ArrowLeft: at - 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key]
    if (event.key === 'Enter' || event.key === ' ') pressed.current = true
    else if (next === undefined) return
    event.preventDefault()
    if (next !== undefined) event.currentTarget.querySelector<HTMLElement>(`[data-number="${keys.at(next % keys.length)}"]`)?.focus()
  }
  return (
    <div className="ov-bench-line" role="toolbar" aria-label="Preview" onKeyDown={onKeyDown}>
      <OverlayView config={config} sample={EXAMPLE} press={press} />
    </div>
  )
}
