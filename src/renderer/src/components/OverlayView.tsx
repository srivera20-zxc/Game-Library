import type { CSSProperties } from 'react'
import { formatValue, GROUPS, METRICS, rate, type Metric, type OverlayConfig, type Sample } from '../../../shared/overlay'

/** Adds see-through to `#rrggbb`. */
const fade = (colour: string, percent: number) => `${colour}${Math.round((percent * 255) / 100).toString(16).padStart(2, '0')}`

const Separator = { line: 'ov-line', dot: 'ov-dot', none: '' }

export function OverlayView({ config: { groups, look, stacked }, sample }: { config: OverlayConfig; sample: Sample | undefined }) {
  const shown = groups.filter(({ show }) => show.length > 0)
  if (shown.length === 0) return null
  const style = {
    '--ov-size': `${look.size}px`, '--ov-radius': `${look.radius}px`, '--ov-background': fade(look.background, look.opacity), '--ov-text': look.text, '--ov-text-opacity': look.textOpacity / 100
  } as CSSProperties
  const names = ['ov', Separator[look.separator], stacked && 'ov-stacked', look.bold && 'ov-bold', look.shadow && 'ov-shadow', look.colourAll && 'ov-all'].filter(Boolean)
  return (
    <div className={names.join(' ')} style={style}>
      {shown.map(({ id, show, colour }) => (
        <span key={id} className="ov-group" style={{ '--ov-group': colour ?? look.title } as CSSProperties}>
          {GROUPS[id].label && <span className="ov-label">{GROUPS[id].label}:</span>}
          {show.map((metric) => <Value key={metric} metric={metric} sample={sample} warn={look.warn} />)}
        </span>
      ))}
    </div>
  )
}

function Value({ metric, sample, warn }: { metric: Metric; sample: Sample | undefined; warn: boolean }) {
  const { unit, digits, ...more } = METRICS[metric]
  const value = sample?.values[metric]
  const about = metric === 'latency' && sample?.latencyEstimated && value !== undefined
  return (
    <span className="ov-value" data-rate={warn ? rate(metric, value) : undefined}>
      {'mark' in more && <span className="ov-mark">{more.mark}</span>}
      {about && '≈'}
      <span className="ov-value" style={{ minWidth: `${digits}ch` }}>{formatValue(metric, value)}</span>
      {unit && value !== undefined && <span className="ov-unit">{unit}</span>}
    </span>
  )
}
