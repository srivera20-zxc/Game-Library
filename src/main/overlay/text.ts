/** Writes the overlay's line in the language of RivaTuner Statistics Server, which draws it inside the game. */
import { decimalsOf, formatValue, GROUPS, METRICS, rate, RATE_COLOURS, shownGroups, type Metric, type OverlayConfig, type Sample, type Spot } from '../../shared/overlay'

/** RivaTuner's numbers for the corners and sides. */
const PLACES: Record<Spot, number> = { topLeft: 0, top: 1, topRight: 2, left: 3, right: 5, bottomLeft: 6, bottom: 7, bottomRight: 8 }
/** Its letters are only those of Western Europe, and it draws only some of the signs. */
const plain = (text: string): string => text.replaceAll('–', '-').replaceAll(/[\u202f\u00a0]/g, ' ').replaceAll(/[^\x20-\x7e°]/g, '')

/** `scale`: of the display that the game is on, because RivaTuner counts in real pixels. */
export function writeText({ groups, metrics, look, stacked, spot, marginX, marginY }: OverlayConfig, sample: Sample, scale = 1): string {
  const paint = (colour: string, text: string, percent = look.textOpacity): string => `<C=${`${Math.round((percent * 255) / 100).toString(16).padStart(2, '0')}${colour.slice(1)}`.toUpperCase()}>${text}<C>`
  const faint = (text: string): string => paint(look.text, text, look.textOpacity * 0.4)
  const pixels = (value: number): number => Math.round(value * scale)
  // The helper turns these pixels into a part of RivaTuner's own font. A font of ours would look the same everywhere, but RivaTuner makes it
  // anew at every change of the line, and the game waits 8 ms for that: a hitch, several times a second.
  const size = `<S=${pixels(look.size)}px>`
  const small = (text: string): string => `<S=-${pixels(look.size * 0.8)}px>${text}${size}`

  const write = (metric: Metric, title: string): string => {
    const { unit, digits, ...more } = METRICS[metric]
    const value = sample.values[metric]
    const decimals = decimalsOf(metric, metrics)
    const text = plain(formatValue(metric, value, decimals))
    // Two spaces are as wide as a digit, so the line does not shake.
    const missing = Math.floor(digits) - decimalsOf(metric) - text.split('.')[0]!.length
    const rating = look.warn ? rate(metric, value) : undefined
    const colour = rating ? RATE_COLOURS[rating] : (metrics[metric]?.colour ?? (look.colourAll ? title : look.text))
    const about = metric === 'latency' && sample.latencyEstimated && value !== undefined ? '~' : ''
    return paint(colour, [
      'mark' in more ? `${small(more.mark)} ` : '', '  '.repeat(Math.max(0, missing)), about, text, unit && metrics[metric]?.unit !== false && value !== undefined ? small(unit) : ''
    ].join(''))
  }

  const lines = shownGroups(groups, sample).map(({ id, show, colour = look.title }) => {
    const { label } = GROUPS[id]
    return [...(label ? [paint(colour, `${label}:`)] : []), ...show.map((metric, at) => (metric === 'session' && at > 0 ? `${faint('-')} ` : '') + write(metric, colour))].join(' ')
  })
  if (lines.length === 0) return ''
  const between = stacked ? ' \n ' : look.separator === 'none' ? '   ' : ` ${faint(look.separator === 'dot' ? '-' : '|')} `
  const place = PLACES[spot]
  // A margin moves the line to the right and down, also from the other sides, and makes its background smaller. The opposite one at the other side makes up for that.
  const x = place % 3 === 1 ? 0 : pixels(marginX) * (place % 3 === 2 ? -1 : 1)
  const y = place >= 3 && place < 6 ? 0 : pixels(marginY) * (place >= 6 ? -1 : 1)
  const corners = pixels(look.radius)
  return [
    `<P${place}>`, x || y ? `<M=${x},${y},${-x || 0},${-y || 0}>` : '', '<L0>', size,
    look.opacity > 0 ? paint(look.background, `<B=0,0${corners > 0 ? `,R${corners}` : ''}>\b`, look.opacity) : '',
    ' ', lines.join(between), ' '
  ].join('')
}
