import type { HdrState } from '../../../shared/types'
import { Icon } from './Icon'

/** `pressed` is missing where the app does not know. */
const SHOWN: Record<HdrState['mainDisplay'], { word: string; hint: string; pressed?: boolean }> = {
  on: { word: 'On', hint: 'HDR is on for your main monitor. Click to turn it off.', pressed: true },
  off: { word: 'Off', hint: 'HDR is off for your main monitor. Click to turn it on.', pressed: false },
  waiting: { word: 'On, not in use', hint: 'HDR is switched on, but Windows is not using it right now. This can happen on battery power. Click to turn it off.', pressed: true },
  unsupported: { word: 'Not supported', hint: 'Your main monitor does not support HDR.' },
  unavailable: { word: 'Unknown', hint: 'Windows did not tell the app whether HDR is on. Click to turn it on.' }
}

/** Turns HDR on the main monitor on or off by hand. */
export function HdrButton({ display, busy, onSwitch }: { display: HdrState['mainDisplay']; busy: boolean; onSwitch: (on: boolean) => void }) {
  const { word, hint, pressed } = SHOWN[display]
  return (
    // Not disabled while busy, because that would take the focus away from the keyboard and the controller.
    <button type="button" className="button hdr-button" title={hint} disabled={display === 'unsupported'} aria-pressed={pressed} aria-busy={busy} aria-disabled={busy || undefined} onClick={() => busy || onSwitch(!pressed)}>
      <Icon name={busy ? 'sync' : 'screen'} className={busy ? 'spinning' : ''} />
      <span>HDR</span>
      <span aria-live="polite">{busy ? 'Switching' : word}</span>
    </button>
  )
}
