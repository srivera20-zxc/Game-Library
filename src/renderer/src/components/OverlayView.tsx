import type { CSSProperties, HTMLAttributes } from 'react'
import { decimalsOf, formatValue, GROUPS, METRICS, rate, RATE_COLOURS, shownGroups, type AllMetricOptions, type GroupId, type Metric, type OverlayConfig, type Sample } from '../../../shared/overlay'

/** Adds see-through to `#rrggbb`. */
const fade = (colour: string, percent: number) => `${colour}${Math.round((percent * 255) / 100).toString(16).padStart(2, '0')}`

const Separator = { line: 'ov-line', dot: 'ov-dot', none: '' }

interface Props {
  config: Pick<OverlayConfig, 'groups' | 'metrics' | 'look' | 'stacked'>
  sample: Sample
  /** Makes the titles and the numbers buttons. */
  press?: (target: { id: GroupId; metric?: Metric }) => HTMLAttributes<HTMLSpanElement>
}

/** Looks like what RivaTuner draws from src/main/overlay/text.ts. */
export function OverlayView({ config: { groups, metrics, look, stacked }, sample, press }: Props) {
  const shown = shownGroups(groups, sample)
  if (shown.length === 0) return null
  const style = {
    '--ov-size': `${look.size}px`, '--ov-radius': `${look.radius}px`, '--ov-background': fade(look.background, look.opacity), '--ov-text': look.text, '--ov-text-opacity': look.textOpacity / 100
  } as CSSProperties
  const names = ['ov', Separator[look.separator], stacked && 'ov-stacked', look.colourAll && 'ov-all'].filter(Boolean)
  return (
    <div className={names.join(' ')} style={style}>
      {shown.map(({ id, show, colour }) => (
        <span key={id} className="ov-group" style={{ '--ov-group': colour ?? look.title } as CSSProperties}>
          {GROUPS[id].label && <span className="ov-label" {...press?.({ id })}>{GROUPS[id].label}:</span>}
          {show.map((metric) => <Value key={metric} metric={metric} options={metrics} sample={sample} warn={look.warn} press={press?.({ id, metric })} />)}
        </span>
      ))}
    </div>
  )
}

/** The point is narrower than a digit. */
const room = (decimals: number) => (decimals > 0 ? decimals + 0.4 : 0)

function Value({ metric, options, sample, warn, press }: { metric: Metric; options: AllMetricOptions; sample: Sample; warn: boolean; press: HTMLAttributes<HTMLSpanElement> | undefined }) {
  const { unit, digits, ...more } = METRICS[metric]
  const value = sample.values[metric]
  const decimals = decimalsOf(metric, options)
  const rating = warn ? rate(metric, value) : undefined
  const about = metric === 'latency' && sample.latencyEstimated && value !== undefined
  return (
    <span className={`ov-value${metric === 'session' ? ' ov-session' : ''}`} style={{ color: rating ? RATE_COLOURS[rating] : options[metric]?.colour }} {...press}>
      {'mark' in more && <span className="ov-mark">{more.mark}</span>}
      {about && '~'}
      <span className="ov-number" style={{ minWidth: `${digits + room(decimals) - room(decimalsOf(metric))}ch` }}>{formatValue(metric, value, decimals)}</span>
      {unit && options[metric]?.unit !== false && value !== undefined && <span className="ov-unit">{unit}</span>}
    </span>
  )
}
