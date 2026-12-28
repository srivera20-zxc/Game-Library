import type { CSSProperties } from 'react'
import { decimalsOf, formatValue, GROUPS, METRICS, rate, type AllMetricOptions, type Metric, type OverlayConfig, type Sample } from '../../../shared/overlay'

/** Adds see-through to `#rrggbb`. */
const fade = (colour: string, percent: number) => `${colour}${Math.round((percent * 255) / 100).toString(16).padStart(2, '0')}`

const Separator = { line: 'ov-line', dot: 'ov-dot', none: '' }

export function OverlayView({ config: { groups, metrics, look, stacked }, sample }: { config: Pick<OverlayConfig, 'groups' | 'metrics' | 'look' | 'stacked'>; sample: Sample | undefined }) {
  // Without frame generation, every frame is a real one. A group with nothing else goes with its title.
  // Most PCs have no program that reads the processor's temperature, and without a game there is no session. A dash would only take up space.
  const empty = (metric: Metric): boolean => (metric === 'real' && !sample?.generating) || ((metric === 'cpuTemp' || metric === 'session') && sample !== undefined && sample.values[metric] === undefined)
  const shown = groups.map((group) => ({ ...group, show: group.show.filter((metric) => !empty(metric)) })).filter(({ show }) => show.length > 0)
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
          {show.map((metric) => <Value key={metric} metric={metric} options={metrics} sample={sample} warn={look.warn} />)}
        </span>
      ))}
    </div>
  )
}

/** The point is narrower than a digit. */
const room = (decimals: number) => (decimals > 0 ? decimals + 0.4 : 0)

function Value({ metric, options, sample, warn }: { metric: Metric; options: AllMetricOptions; sample: Sample | undefined; warn: boolean }) {
  const { unit, digits, ...more } = METRICS[metric]
  const value = sample?.values[metric]
  const decimals = decimalsOf(metric, options)
  const rating = warn ? rate(metric, value) : undefined
  const about = metric === 'latency' && sample?.latencyEstimated && value !== undefined
  return (
    <span className={`ov-value${metric === 'session' ? ' ov-session' : ''}`} data-rate={rating} style={{ color: rating ? undefined : options[metric]?.colour }}>
      {'mark' in more && <span className="ov-mark">{more.mark}</span>}
      {about && '≈'}
      <span className="ov-number" style={{ minWidth: `${digits + room(decimals) - room(decimalsOf(metric))}ch` }}>{formatValue(metric, value, decimals)}</span>
      {unit && options[metric]?.unit !== false && value !== undefined && <span className="ov-unit">{unit}</span>}
    </span>
  )
}
