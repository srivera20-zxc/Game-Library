import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'
import { formatValue, METRICS, rate, type Metric, type OverlayConfig, type Sample, type Tile } from '../../../shared/overlay'

/** The last values of every metric, oldest first, for the graphs. */
export type History = Partial<Record<Metric, number[]>>
export const NO_HISTORY: History = {}

/** Half a minute at two samples a second. Frame times come one by one, so theirs is shorter. */
const POINTS = 60
const FRAME_POINTS = 240

export function addSample(history: History, { values, frames }: Sample): History {
  const next: History = { ...history }
  for (const [metric, value] of Object.entries(values) as [Metric, number | undefined][]) {
    if (value === undefined) delete next[metric]
    else if (metric !== 'frameTime') next[metric] = [...(next[metric] ?? []), value].slice(-POINTS)
  }
  if (values.frameTime !== undefined) next.frameTime = [...(history.frameTime ?? []), ...frames].slice(-FRAME_POINTS)
  return next
}

/** Full height for what cannot pass 100%, otherwise a little more than the highest value. */
function points(metric: Metric, history: number[], most: number | undefined): string {
  const top = METRICS[metric].unit === '%' ? 100 : (most ?? Math.max(...history, metric === 'frameTime' ? 20 : 1) * 1.1)
  const step = 100 / Math.max(1, history.length - 1)
  return history.map((value, i) => `${(i * step).toFixed(2)},${(30 - (30 * Math.min(value, top)) / top).toFixed(2)}`).join(' ')
}

/** A colour with see-through as `rgb(… / …)`. */
const fade = (colour: string, percent: number) => `${colour}${Math.round((percent * 255) / 100).toString(16).padStart(2, '0')}`

export function overlayStyle({ columns, look }: OverlayConfig): CSSProperties {
  return {
    '--ov-columns': columns, '--ov-size': `${look.size}px`, '--ov-gap': `${look.gap}px`, '--ov-padding': `${look.padding}px`, '--ov-radius': `${look.radius}px`, '--ov-border': `${look.border}px`,
    '--ov-background': fade(look.background, look.opacity), '--ov-text': look.text, '--ov-label': look.label, '--ov-accent': look.accent, opacity: look.alpha / 100
  } as CSSProperties
}

export const overlayClass = ({ look }: OverlayConfig) => `ov ov-${look.shape} ${look.bold ? 'ov-bold' : ''} ${look.shadow ? 'ov-shadow' : ''}`

export const tilePlace = ({ column, row, width }: Tile): CSSProperties => ({ gridColumn: `${column + 1} / span ${width}`, gridRow: row + 1 })

interface TileProps extends HTMLAttributes<HTMLDivElement> {
  tile: Tile
  config: OverlayConfig
  sample: Sample | undefined
  history: History
  children?: ReactNode
}

export function TileView({ tile, config: { look }, sample, history, children, className = '', style, ...rest }: TileProps) {
  const { metric, display, colour } = tile
  const { short, unit } = METRICS[metric]
  const value = sample?.values[metric]
  const most = sample?.most[metric]
  const line = history[metric]
  const number = (
    <span className="ov-value" style={colour ? { color: colour } : undefined}>
      {metric === 'latency' && sample?.latencyEstimated && value !== undefined && <span className="ov-about">≈</span>}
      {formatValue(metric, value)}
      {unit && value !== undefined && <span className="ov-unit">{unit}</span>}
    </span>
  )
  const label = look.labels && <span className="ov-label">{short}</span>
  const full = unit === '%' ? 100 : (most ?? (line ? Math.max(...line) : undefined))
  return (
    <div {...rest} className={`ov-tile ${className}`} data-rate={look.warn && !colour ? rate(metric, value) : undefined} style={{ ...tilePlace(tile), ...(colour && { '--ov-tile': colour }), ...style } as CSSProperties}>
      {display === 'number' ? <>{label}{number}</> : <div className="ov-line">{label}{number}</div>}
      {display === 'graph' && (
        <svg className="ov-graph" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true">{line && line.length > 1 && <polyline points={points(metric, line, most)} />}</svg>
      )}
      {display === 'bar' && <div className="ov-bar"><span style={{ width: `${value !== undefined && full ? Math.min(100, (100 * value) / full) : 0}%` }} /></div>}
      {children}
    </div>
  )
}

export function OverlayView({ config, sample, history }: { config: OverlayConfig; sample: Sample | undefined; history: History }) {
  if (config.tiles.length === 0) return null
  return (
    <div className={overlayClass(config)} style={overlayStyle(config)}>
      {config.tiles.map((tile) => <TileView key={tile.metric} {...{ tile, config, sample, history }} />)}
    </div>
  )
}
