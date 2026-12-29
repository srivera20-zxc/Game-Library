import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { EXAMPLE, freeLayoutName, LAYOUT_LIMITS, readLayout, writeLayout, type LayoutConfig, type OverlayLayout } from '../../../shared/overlay'
import { useOrder } from '../order'
import { LAYOUTS_FULL, type Write } from '../useDraft'
import type { Run, Success } from '../useLibrary'
import { Dialog, NameDialog } from './Dialog'
import { Icon } from './Icon'
import { OverlayView } from './OverlayView'
import { Menu } from './Popup'
import { checkLayoutName } from './SaveBar'
import { Category } from './SettingsParts'

interface Props {
  layouts: OverlayLayout[]
  /** The one on the page. */
  current: OverlayLayout | undefined
  /** The page has another look than it. */
  changed: boolean
  run: Run
  write: Write
  onApply: (layout: OverlayLayout) => void
}

type Asking = { kind: 'import' } | { kind: 'rename'; layout: OverlayLayout }
type Change = (now: OverlayLayout[]) => OverlayLayout[]

export function Layouts({ layouts, current, changed, run, write, onApply }: Props) {
  const [asking, setAsking] = useState<Asking>()
  const importButton = useRef<HTMLButtonElement>(null)
  const change = (next: Change, success?: Success) => write(({ overlayLayouts = [] }) => ({ overlayLayouts: next(overlayLayouts) }), success)

  const [moved, setMoved] = useState<OverlayLayout[]>()
  const order = useOrder(moved ?? layouts, setMoved, async (next) => {
    const place = new Map(next.map(({ id }, at) => [id, at]))
    await change((now) => [...now].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity)))
    setMoved((latest) => (latest === next ? undefined : latest))
  })

  const add = (name: string, config: LayoutConfig, after?: OverlayLayout, success?: Success) => void change((now) => {
    const at = after ? now.findIndex((one) => one.id === after.id) + 1 : 0
    return now.toSpliced(at || now.length, 0, { id: crypto.randomUUID(), name: freeLayoutName(name, now), config })
  }, success)
  const remove = (layout: OverlayLayout, at: number) => {
    // The row takes the focus with it when it goes.
    const rows = order.list.current!.children
    const near = (rows[at + 1] ?? rows[at - 1])?.querySelector<HTMLElement>('.ov-layout')
    ;(near ?? importButton.current)?.focus({ preventScroll: true })
    const restore: Change = (now) => (now.some(({ id }) => id === layout.id) ? now : now.toSpliced(at, 0, { ...layout, name: freeLayoutName(layout.name, now) }))
    void change((now) => now.filter(({ id }) => id !== layout.id), { text: `Deleted “${layout.name}”.`, actions: [{ label: 'Undo', onSelect: () => void change(restore) }] })
  }
  const share = (layout: OverlayLayout) =>
    void run('copyLayout', async () => (copy(writeLayout(layout)) ? { ok: true } : { ok: false, error: 'The layout could not be copied. Try again.' }), `Copied “${layout.name}”. Paste it anywhere to share it.`)

  const full = layouts.length >= LAYOUT_LIMITS.count
  return (
    <Category id="layouts" title="Saved looks" icon="folder" summary={current ? `${current.name}${changed ? ', changed' : ''}` : layouts.length > 0 ? `${layouts.length} saved` : 'None yet'}>
      <div className="part ov-layouts-head">
        <p>{full ? LAYOUTS_FULL : layouts.length === 0 ? 'Save as new, at the top, keeps this look here.' : 'Select one to use it.'}</p>
        <button ref={importButton} type="button" className="button" disabled={full} onClick={() => setAsking({ kind: 'import' })}>Import</button>
      </div>
      {layouts.length > 0 && (
        <ul ref={order.list} className="ov-layouts">
          {(moved ?? layouts).map((layout, at) => {
            const { id, name, config } = layout
            const used = current?.id === id
            return (
              <li key={id} className={id === order.dragged ? 'dragged' : ''} data-used={used || undefined}>
                <button type="button" className="ov-grip" aria-label={`Move ${name}, place ${at + 1} of ${layouts.length}. Use the up and down arrows.`} title="Drag to change the order" {...order.handle(id, at)}><Icon name="list" /></button>
                <button type="button" className="ov-layout" aria-pressed={used && !changed} title={used && changed ? `Back to “${name}” as it was saved` : `Use “${name}”`} onClick={() => onApply(layout)}>
                  <span className="ov-layout-name"><span>{name}</span>{used && <span className="ov-layout-state">{changed ? 'Changed' : 'In use'}</span>}</span>
                  <Picture config={config} />
                </button>
                <Menu label={`More for ${name}`} items={[
                  { label: 'Rename', onSelect: () => setAsking({ kind: 'rename', layout }) },
                  { label: 'Duplicate', onSelect: () => add(name, config, layout) },
                  { label: 'Copy to share', onSelect: () => share(layout) },
                  { label: 'Delete', onSelect: () => remove(layout, at) }
                ]} />
              </li>
            )
          })}
        </ul>
      )}
      {asking?.kind === 'rename' && (
        <NameDialog title={`Rename “${asking.layout.name}”`} confirm="Rename" initial={asking.layout.name} check={(input) => checkLayoutName(input, layouts, asking.layout)} onClose={() => setAsking(undefined)}
          onSubmit={(name) => { setAsking(undefined); void change((now) => now.map((one) => (one.id === asking.layout.id ? { ...one, name } : one))) }} />
      )}
      {asking?.kind === 'import' && (
        <ImportDialog onClose={() => setAsking(undefined)}
          onImport={({ name, config }) => { setAsking(undefined); add(name, config, undefined, `Added “${freeLayoutName(name, layouts)}”.`) }} />
      )}
    </Category>
  )
}

/** The page has no permission for the clipboard, but copying from a click needs none. */
function copy(text: string): boolean {
  const write = (event: ClipboardEvent) => {
    event.clipboardData!.setData('text/plain', text)
    event.preventDefault()
  }
  document.addEventListener('copy', write, { once: true })
  const done = document.execCommand('copy')
  document.removeEventListener('copy', write)
  return done
}

function ImportDialog({ onImport, onClose }: { onImport: (layout: Pick<OverlayLayout, 'name' | 'config'>) => void; onClose: () => void }) {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const found = useMemo(() => readLayout(text), [text])
  const submit = () => {
    if (found) onImport(found)
    else setError(text.trim() ? 'This is not a whole layout. Copy all of the text that was shared, and paste it again.' : 'Paste a layout first.')
  }
  return (
    <Dialog title="Import a layout" confirm="Import" error={error} onConfirm={submit} onClose={onClose}>
      <label className="field">
        Paste the text that was shared
        <textarea autoFocus className="ov-paste" rows={5} spellCheck={false} value={text} aria-invalid={error !== ''} onChange={(event) => { setText(event.target.value); setError('') }} />
      </label>
      {found && <div className="ov-found" role="status"><span>{found.name}</span><Picture config={found.config} /></div>}
    </Dialog>
  )
}

/** The overlay of a layout, made smaller where it does not fit. */
function Picture({ config }: { config: LayoutConfig }) {
  const box = useRef<HTMLSpanElement>(null)
  const line = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const fit = () => {
      const { clientWidth, clientHeight } = box.current!
      const { offsetWidth, offsetHeight, style } = line.current!
      style.scale = String(Math.min(1, (clientWidth - 12) / Math.max(1, offsetWidth), (clientHeight - 8) / Math.max(1, offsetHeight)))
    }
    fit()
    const watcher = new ResizeObserver(fit)
    watcher.observe(box.current!)
    watcher.observe(line.current!)
    return () => watcher.disconnect()
  }, [])
  return <span ref={box} className="ov-picture" aria-hidden="true"><span ref={line}><OverlayView config={config} sample={EXAMPLE} /></span></span>
}
