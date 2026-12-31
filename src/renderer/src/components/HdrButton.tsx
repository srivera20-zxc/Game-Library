import type { HdrState } from '../../../shared/types'
import { Icon } from './Icon'

/** `isOn` is missing where the app does not know. `word` is for what the switch alone does not show. */
const SHOWN: Record<HdrState['mainDisplay'], { word?: string; hint: string; isOn?: boolean }> = {
  on: { hint: 'HDR is on for your main monitor. Click to turn it off.', isOn: true },
  off: { hint: 'HDR is off for your main monitor. Click to turn it on.', isOn: false },
  waiting: { word: 'Not in use', hint: 'HDR is switched on, but Windows is not using it right now. This can happen on battery power. Click to turn it off.', isOn: true },
  unsupported: { word: 'Not supported', hint: 'Your main monitor does not support HDR.' },
  unavailable: { word: 'Unknown', hint: 'Windows did not tell the app whether HDR is on. Click to turn it on.' }
}

/** The switch for HDR on the main monitor. Only the switch itself can be clicked. */
export function HdrButton({ display, busy, onSwitch }: { display: HdrState['mainDisplay']; busy: boolean; onSwitch: (on: boolean) => void }) {
  const { word, hint, isOn = false } = SHOWN[display]
  return (
    <div className="hdr-row" title={hint}>
      <Icon name={busy ? 'sync' : 'screen'} className={busy ? 'spinning' : ''} />
      <span>HDR</span>
      <span aria-live="polite">{busy ? 'Switching' : word}</span>
      {/* Not disabled while busy, because that would take the focus away from the keyboard and the controller. */}
      <button type="button" role="switch" className="switch hdr-button" aria-label="HDR" title={hint} disabled={display === 'unsupported'} aria-checked={isOn} aria-busy={busy} aria-disabled={busy || undefined} onClick={() => busy || onSwitch(!isOn)} />
    </div>
  )
}
