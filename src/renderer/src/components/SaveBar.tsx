import { useEffect, useRef, useState } from 'react'
import { freeLayoutName, LAYOUT_LIMITS, parseLayoutName, type OverlayLayout } from '../../../shared/overlay'
import { sameName } from '../../../shared/collections'
import type { NameCheck } from '../library'
import { LAYOUTS_FULL } from '../useDraft'
import { Dialog, NameDialog } from './Dialog'

export function checkLayoutName(input: string, layouts: OverlayLayout[], current?: OverlayLayout): NameCheck {
  const text = input.trim()
  if (!text) return { ok: false, error: 'Enter a name.' }
  if (text.length > LAYOUT_LIMITS.name) return { ok: false, error: `Use ${LAYOUT_LIMITS.name} characters or fewer.` }
  const name = parseLayoutName(text)
  if (name === undefined) return { ok: false, error: 'Use letters, digits and signs only.' }
  return layouts.some((other) => other.id !== current?.id && sameName(other.name, name)) ? { ok: false, error: `“${name}” already exists.` } : { ok: true, name }
}

interface Props {
  layouts: OverlayLayout[]
  /** The one that Save changes. */
  layout: OverlayLayout | undefined
  unsaved: boolean
  onSave: () => void
  onSaveAs: (name: string) => void
  onDiscard: () => void
}

/** Which look is on the page, and whether it is saved. Stays at the top with the preview. */
export function SaveBar({ layouts, layout, unsaved, onSave, onSaveAs, onDiscard }: Props) {
  const [naming, setNaming] = useState(false)
  const full = layouts.length >= LAYOUT_LIMITS.count
  return (
    <div className="ov-save">
      <p role="status"><strong>{layout?.name ?? 'Your overlay'}</strong>{unsaved && <span>Unsaved changes</span>}</p>
      {unsaved && <button type="button" className="button" onClick={onDiscard}>Discard</button>}
      <button type="button" className="button" title={full ? LAYOUTS_FULL : 'Save this look as a new layout'} disabled={full} onClick={() => setNaming(true)}>Save as new</button>
      <button type="button" className={`button ${unsaved ? 'primary' : ''}`} title="Save (Ctrl + S)" disabled={!unsaved} onClick={onSave}>Save</button>
      {naming && (
        <NameDialog title="Save as a new layout" confirm="Save" initial={freeLayoutName('My layout', layouts)} check={(input) => checkLayoutName(input, layouts)} onClose={() => setNaming(false)}
          onSubmit={(name) => { setNaming(false); onSaveAs(name) }}>
          <p>Saves how the overlay looks and where it is.{layout && ` “${layout.name}” stays as it was.`}</p>
        </NameDialog>
      )}
    </div>
  )
}

export function UnsavedDialog({ layout, onSave, onDiscard, onClose }: { layout: OverlayLayout | undefined; onSave: () => void; onDiscard: () => void; onClose: () => void }) {
  const discard = useRef<HTMLButtonElement>(null)
  // The first button would get the focus, and Enter would throw the changes away.
  useEffect(() => discard.current!.form!.querySelector<HTMLElement>('[type="submit"]')!.focus(), [])
  return (
    <Dialog title="Save your changes?" confirm="Save" cancel="Keep editing" aside={<button ref={discard} type="button" className="button" onClick={onDiscard}>Discard</button>} onConfirm={onSave} onClose={onClose}>
      <p>{layout ? `The changes to “${layout.name}” are not saved.` : 'The changes to the overlay are not saved.'}</p>
    </Dialog>
  )
}
