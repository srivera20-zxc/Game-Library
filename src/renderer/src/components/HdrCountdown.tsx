import { useEffect, useState } from 'react'
import type { LibraryApi } from '../../../shared/types'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'

const KEPT = 'HDR stays on this time. After your next HDR game it turns off as usual.'

/** After a game: HDR is about to turn off. `at`: when, in milliseconds since 1970. */
export function HdrCountdown({ at, api, busy, run }: { at: number; api: Pick<LibraryApi, 'answerHdr'>; busy: boolean; run: Run }) {
  const left = (): number => Math.max(0, Math.ceil((at - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(left)
  useEffect(() => {
    setSeconds(left())
    const timer = setInterval(() => setSeconds(left()), 250)
    return () => clearInterval(timer)
  }, [at])
  const answer = (keep: boolean) => void run('hdr-countdown', () => api.answerHdr(keep), keep ? KEPT : undefined)
  return (
    <div className="toast hdr-countdown">
      {/* A screen reader would read out every second. */}
      <span><span className="sr-only">HDR is about to turn off.</span><span aria-hidden="true">{seconds > 0 ? <>HDR turns off in <b>{seconds}</b> s</> : 'Turning HDR off'}</span></span>
      <button type="button" className="button primary" disabled={busy || seconds === 0} onClick={() => answer(true)}>Keep HDR on</button>
      <button type="button" className="link" disabled={busy || seconds === 0} onClick={() => answer(false)}>Turn off now</button>
    </div>
  )
}

/** HDR has just turned off after a game. */
export function HdrIsOff({ api, busy, run, onDismiss }: { api: Pick<LibraryApi, 'turnHdrBackOn'>; busy: boolean; run: Run; onDismiss: () => void }) {
  return (
    <div className="toast">
      <span>HDR is off.</span>
      <button type="button" className="button primary" disabled={busy} onClick={() => void run('hdr-back', () => api.turnHdrBackOn(), KEPT)}>Turn HDR back on</button>
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={onDismiss}><Icon name="close" /></button>
    </div>
  )
}
