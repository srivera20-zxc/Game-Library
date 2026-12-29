import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { NameCheck } from '../library'

interface DialogProps {
  title: string
  children: ReactNode
  confirm: string
  /** What closing means, in place of Cancel. */
  cancel?: string
  danger?: boolean
  wide?: boolean
  /** There is nothing to cancel. */
  readOnly?: boolean
  /** The way forward is in the dialog itself. */
  plain?: boolean
  /** Shown next to the buttons. */
  error?: string
  /** A second way forward, to the left of the buttons. */
  aside?: ReactNode
  onConfirm: () => void
  onClose: () => void
}

/** The native element supplies the focus trap and Escape. */
export function Dialog({ title, children, confirm, cancel = 'Cancel', danger, wide, readOnly, plain, error, aside, onConfirm, onClose }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  // Read while rendering, because autofocus has already moved it by the time effects run.
  const [opener] = useState(() => document.activeElement)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // A body that scrolls takes the focus, which draws a line around it.
    if (document.activeElement?.classList.contains('dialog-body')) dialog.querySelector<HTMLElement>('[data-autofocus], .dialog-actions button')?.focus()
    return () => {
      dialog.close()
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [opener])
  return (
    <dialog ref={ref} className={`dialog ${wide ? 'wide' : ''}`} aria-labelledby="dialog-title" onCancel={(event) => { event.preventDefault(); onClose() }}>
      <form onSubmit={(event) => { event.preventDefault(); onConfirm() }}>
        <h2 id="dialog-title">{title}</h2>
        <div className="dialog-body">{children}</div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          {aside}
          <span className="toolbar-gap" />
          {!readOnly && <button type="button" className="button" onClick={onClose}><span>{cancel}</span></button>}
          <button type="submit" className={`button ${danger ? 'danger' : plain ? '' : 'primary'}`}><span>{confirm}</span></button>
        </div>
      </form>
    </dialog>
  )
}

interface NameDialogProps {
  title: string
  confirm: string
  initial?: string
  children?: ReactNode
  aside?: ReactNode
  check: (input: string) => NameCheck
  onSubmit: (name: string) => void
  onClose: () => void
}

export function NameDialog({ title, confirm, initial = '', children, aside, check, onSubmit, onClose }: NameDialogProps) {
  const [text, setText] = useState(initial)
  const [error, setError] = useState('')
  const submit = () => {
    const result = check(text)
    if (result.ok) onSubmit(result.name)
    else setError(result.error)
  }
  return (
    <Dialog title={title} confirm={confirm} aside={aside} onConfirm={submit} onClose={onClose}>
      <label className="field">
        Name
        <input autoFocus value={text} onFocus={(event) => event.target.select()} aria-invalid={error !== ''} aria-describedby="name-error" onChange={(event) => { setText(event.target.value); setError('') }} />
      </label>
      <p id="name-error" className="field-error" role="alert">{error}</p>
      {children}
    </Dialog>
  )
}
