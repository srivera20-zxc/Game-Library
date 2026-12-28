import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { EXAMPLE, freeLayoutName, isSame, LAYOUT_LIMITS, layoutOf, parseLayoutName, readLayout, writeLayout, type LayoutConfig, type OverlayConfig, type OverlayLayout } from '../../../shared/overlay'
import { sameName } from '../../../shared/collections'
import type { LibraryApi } from '../../../shared/types'
import type { History } from '../history'
import type { NameCheck } from '../library'
import { useOrder } from '../order'
import type { Run, Success } from '../useLibrary'
import { Dialog, NameDialog } from './Dialog'
import { Icon } from './Icon'
import { OverlayView } from './OverlayView'
import { Menu } from './Popup'
import { Category } from './SettingsParts'

interface Props {
  api: LibraryApi
  layouts: OverlayLayout[]
  history: History<OverlayConfig>
  run: Run
  onApply: (config: LayoutConfig) => void
}

type Asking = { kind: 'save' } | { kind: 'import' } | { kind: 'rename'; layout: OverlayLayout }
type Change = (now: OverlayLayout[]) => OverlayLayout[]

const FULL = `You can keep ${LAYOUT_LIMITS.count} layouts. Delete one to add another.`

export function Layouts({ api, layouts, history, run, onApply }: Props) {
  const [asking, setAsking] = useState<Asking>()
  /** Only decides between layouts that look the same, so that the mark stays where it is. */
  const [picked, setPicked] = useState<string>()
  const inUse = useMemo(() => layoutInUse(layouts, history, picked), [layouts, history, picked])
  useEffect(() => { if (inUse) setPicked(inUse.id) }, [inUse])
  const saveButton = useRef<HTMLButtonElement>(null)

  const turns = useRef({ count: 0, last: Promise.resolve() as Promise<unknown> })
  /** One after another, each from what is saved by then. An Undo can come much later, also after this page has closed. */
  const change = (next: Change, success?: Success) => run(`layouts:${turns.current.count++}`, () => {
    const turn = turns.current.last.then(async () => {
      const wanted = next((await api.getSnapshot()).settings.overlayLayouts ?? [])
      return wanted.length > LAYOUT_LIMITS.count ? { ok: false as const, error: FULL } : api.updateSettings({ overlayLayouts: wanted })
    })
    turns.current.last = turn.catch(() => undefined)
    return turn
  }, success)
  const patch = (id: string, fields: Partial<OverlayLayout>): Change => (now) => now.map((one) => (one.id === id ? { ...one, ...fields } : one))

  const [moved, setMoved] = useState<OverlayLayout[]>()
  const order = useOrder(moved ?? layouts, setMoved, async (next) => {
    const place = new Map(next.map(({ id }, at) => [id, at]))
    await change((now) => [...now].sort((a, b) => (place.get(a.id) ?? Infinity) - (place.get(b.id) ?? Infinity)))
    setMoved((latest) => (latest === next ? undefined : latest))
  })

  const add = (name: string, config: LayoutConfig, after?: OverlayLayout, success?: Success) => {
    const id = crypto.randomUUID()
    void change((now) => {
      const at = after ? now.findIndex((one) => one.id === after.id) + 1 : 0
      return now.toSpliced(at || now.length, 0, { id, name: freeLayoutName(name, now), config })
    }, success)
    return id
  }
  const update = ({ id, name, config }: OverlayLayout) => {
    setPicked(id)
    void change(patch(id, { config: layoutOf(history.now) }), { text: `Updated “${name}”.`, actions: [{ label: 'Undo', onSelect: () => void change(patch(id, { config })) }] })
  }
  const remove = (layout: OverlayLayout, at: number) => {
    // The row takes the focus with it when it goes.
    const rows = order.list.current!.children
    const near = (rows[at + 1] ?? rows[at - 1])?.querySelector<HTMLElement>('.ov-layout')
    ;(near ?? saveButton.current)?.focus({ preventScroll: true })
    const restore: Change = (now) => (now.some(({ id }) => id === layout.id) ? now : now.toSpliced(at, 0, { ...layout, name: freeLayoutName(layout.name, now) }))
    void change((now) => now.filter(({ id }) => id !== layout.id), { text: `Deleted “${layout.name}”.`, actions: [{ label: 'Undo', onSelect: () => void change(restore) }] })
  }
  const share = (layout: OverlayLayout) =>
    void run('copyLayout', async () => (copy(writeLayout(layout)) ? { ok: true } : { ok: false, error: 'The layout could not be copied. Try again.' }), `Copied “${layout.name}”. Paste it anywhere to share it.`)

  const checkName = (input: string, current?: OverlayLayout): NameCheck => {
    const text = input.trim()
    if (!text) return { ok: false, error: 'Enter a name.' }
    if (text.length > LAYOUT_LIMITS.name) return { ok: false, error: `Use ${LAYOUT_LIMITS.name} characters or fewer.` }
    const name = parseLayoutName(text)
    if (name === undefined) return { ok: false, error: 'Use letters, digits and signs only.' }
    return layouts.some((other) => other.id !== current?.id && sameName(other.name, name)) ? { ok: false, error: `“${name}” already exists.` } : { ok: true, name }
  }

  const full = layouts.length >= LAYOUT_LIMITS.count
  return (
    <Category id="layouts" title="Saved looks" icon="folder" summary={inUse ? `${inUse.name}${isSame(inUse.config, layoutOf(history.now)) ? '' : ', changed'}` : layouts.length > 0 ? `${layouts.length} saved` : 'None yet'}>
      <div className="part ov-layouts-head">
        <p>{full ? FULL : layouts.length === 0 ? 'Save how the overlay looks now, and come back to it with one click.' : 'Select one to use it.'}</p>
        <div className="card-actions">
          <button type="button" className="button" disabled={full} onClick={() => setAsking({ kind: 'import' })}>Import</button>
          <button ref={saveButton} type="button" className="button" disabled={full} onClick={() => setAsking({ kind: 'save' })}><Icon name="plus" />Save this look</button>
        </div>
      </div>
      {layouts.length > 0 && (
        <ul ref={order.list} className="ov-layouts">
          {(moved ?? layouts).map((layout, at) => {
            const { id, name, config } = layout
            const used = inUse?.id === id
            const changed = used && !isSame(config, layoutOf(history.now))
            return (
              <li key={id} className={id === order.dragged ? 'dragged' : ''} data-used={used || undefined}>
                <button type="button" className="ov-grip" aria-label={`Move ${name}, place ${at + 1} of ${layouts.length}. Use the up and down arrows.`} title="Drag to change the order" {...order.handle(id, at)}><Icon name="list" /></button>
                <button type="button" className="ov-layout" aria-pressed={used && !changed} title={changed ? `Back to “${name}” as it was saved` : `Use “${name}”`} onClick={() => { setPicked(id); onApply(config) }}>
                  <span className="ov-layout-name"><span>{name}</span>{used && <span className="ov-layout-state">{changed ? 'Changed' : 'In use'}</span>}</span>
                  <Picture config={config} />
                </button>
                {changed && <button type="button" className="button compact" title={`Save this look in “${name}”`} onClick={({ currentTarget }) => {
                  // This button goes away, so its row takes the focus.
                  currentTarget.closest('li')!.querySelector<HTMLElement>('.ov-layout')!.focus()
                  update(layout)
                }}>Update</button>}
                <Menu label={`More for ${name}`} items={[
                  ...(used && !changed ? [] : [{ label: 'Replace with this look', onSelect: () => update(layout) }]),
                  { label: 'Rename', onSelect: () => setAsking({ kind: 'rename', layout }) },
                  { label: 'Duplicate', onSelect: () => void add(name, config, layout) },
                  { label: 'Copy to share', onSelect: () => share(layout) },
                  { label: 'Delete', onSelect: () => remove(layout, at) }
                ]} />
              </li>
            )
          })}
        </ul>
      )}
      {asking?.kind === 'save' && (
        <NameDialog title="Save this look" confirm="Save" initial={freeLayoutName('My layout', layouts)} check={checkName} onClose={() => setAsking(undefined)}
          onSubmit={(name) => { setAsking(undefined); setPicked(add(name, layoutOf(history.now))) }}>
          <p>Saves everything about how the overlay looks and where it is. The shortcut and when it shows stay as they are.</p>
        </NameDialog>
      )}
      {asking?.kind === 'rename' && (
        <NameDialog title={`Rename “${asking.layout.name}”`} confirm="Rename" initial={asking.layout.name} check={(input) => checkName(input, asking.layout)} onClose={() => setAsking(undefined)}
          onSubmit={(name) => { setAsking(undefined); void change(patch(asking.layout.id, { name })) }} />
      )}
      {asking?.kind === 'import' && (
        <ImportDialog onClose={() => setAsking(undefined)}
          onImport={({ name, config }) => { setAsking(undefined); add(name, config, undefined, `Added “${freeLayoutName(name, layouts)}”.`) }} />
      )}
    </Category>
  )
}

/** The layout that the present look is, or else the last one that it was since this page opened. */
function layoutInUse(layouts: OverlayLayout[], { now, past }: History<OverlayConfig>, picked: string | undefined): OverlayLayout | undefined {
  const first = layouts.find(({ id }) => id === picked)
  const candidates = first ? [first, ...layouts] : layouts
  for (const look of [now, ...past.toReversed()]) {
    const present = layoutOf(look)
    const found = candidates.find(({ config }) => isSame(config, present))
    if (found) return found
  }
  return undefined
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
