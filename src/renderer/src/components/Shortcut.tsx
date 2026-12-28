import { useState, type KeyboardEvent } from 'react'
import { isShortcut } from '../../../shared/overlay'
import { showShortcut, shortcutFrom } from '../shortcut'
import { Icon } from './Icon'

/** Shows a shortcut, and takes a new one from the keyboard. `onRemove`: it can also have none. */
export function Shortcut({ value, onChange, onRemove }: { value: string; onChange: (shortcut: string) => void; onRemove?: () => void }) {
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const onKeyDown = (event: KeyboardEvent) => {
    if (!listening) return
    // Tab still leaves the button.
    if (event.key === 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') return setListening(false)
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) return
    const next = shortcutFrom(event.nativeEvent)
    if (!next || !isShortcut(next)) return setError('Use Ctrl or Alt with a letter, digit or arrow, or an F key.')
    setError('')
    setListening(false)
    onChange(next)
  }
  return (
    <div className="ov-shortcut">
      <span>Shortcut</span>
      <button type="button" className="button" data-listening={listening || undefined} aria-label={`Shortcut: ${value ? showShortcut(value) : 'none'}. Select to change it.`} onClick={() => { setError(''); setListening(true) }} onBlur={() => setListening(false)} onKeyDown={onKeyDown}>{listening ? 'Press the new keys' : value ? showShortcut(value) : 'Choose keys'}</button>
      {onRemove && value && <button type="button" className="icon-button" aria-label="Remove the shortcut" title="Remove the shortcut" onClick={onRemove}><Icon name="close" /></button>}
      <span className="field-error" role="alert">{error}</span>
    </div>
  )
}
