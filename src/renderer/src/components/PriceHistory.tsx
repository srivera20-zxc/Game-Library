import { useEffect, useMemo, useState } from 'react'
import type { Comparison, Wish } from '../../../shared/deals'
import type { LibraryApi } from '../../../shared/types'
import { usd } from '../deals'
import { formatDate, formatSince } from '../format'
import { amountIn, cut, figuresOf, priceAt, RANGES, readingText, stepsOf, summary, verdict, viewsOf, type ChartView, type RangeId } from '../price-chart'
import { useFound } from '../useFound'
import type { CardActions } from './DealCards'

const DAY_MS = 86_400_000
/** In the units of the drawing, which is as wide as the dialog. */
const [WIDTH, HEIGHT, LEFT, RIGHT, TOP, BOTTOM] = [572, 190, 58, 8, 10, 24]

interface Props {
  game: Comparison
  wish?: Wish
  api: Pick<LibraryApi, 'findHistory'>
  /** Whether there is a key for the full history. */
  connected: boolean
  actions: Omit<CardActions, 'onPrices'>
}

/** What a game cost before, with where it comes from. */
export function PriceHistory({ game, wish, api, connected, actions }: Props) {
  const { gameId, steamAppId, title, lowest } = game
  const { found, retry } = useFound(`${gameId}|${steamAppId}|${connected}`, () => api.findHistory({ ...(gameId && { gameId }), ...(steamAppId && { steamAppId }), title }))
  const views = useMemo(() => (found?.ok ? viewsOf(found.data) : []), [found])
  const [chosen, setChosen] = useState<string>()
  const [range, setRange] = useState<RangeId>('1y')
  const view = views.find(({ id }) => id === chosen) ?? views[0]
  const itad = found?.ok ? found.data.itad : undefined
  const problem = found && (found.ok ? found.data.problem : found.error)
  const site = <button type="button" className="link" onClick={() => actions.onOpen({ to: 'itad' })}>IsThereAnyDeal</button>
  const groups = [...new Set(views.map(({ group }) => group))]
  return (
    <section className="history" aria-labelledby="history-title" aria-busy={!found}>
      <div className="history-head">
        <h3 id="history-title">Price history</h3>
        {view && views.length > 1 && (
          <select aria-label="Which prices" value={view.id} onChange={({ target }) => setChosen(target.value)}>
            {groups.map((group) => <optgroup key={group} label={group}>{views.filter((one) => one.group === group).map(({ id, label }) => <option key={id} value={id}>{label}</option>)}</optgroup>)}
          </select>
        )}
        {view && (
          <div className="segmented words" role="group" aria-label="How far back">
            {RANGES.map(({ id, label }) => <button key={id} type="button" aria-pressed={range === id} onClick={() => setRange(id)}>{label}</button>)}
          </div>
        )}
      </div>
      {!found && <div className="history-wait waiting" role="status" aria-label="Loading the price history" />}
      {problem && <p className="old" role="status">{problem} <button type="button" className="link" onClick={retry}>Try again</button></p>}
      {view && <Chart key={view.id} view={view} range={range} wanted={wantedIn(view, wish)} ever={view.source === 'seen' && 'code' in view.money ? lowest : undefined} />}
      {found && !view && !problem && <p>The app has not seen a price for this game before.</p>}
      {found && (
        <p className="source">
          {view?.source === 'itad'
            ? <>From {site}{itad && <>, as of {formatSince(new Date(itad.at).toISOString(), Date.now()).toLowerCase()}</>}. Its prices are for your region and are not converted.{itad && itad.title.toLowerCase() !== title.toLowerCase() && <> There, this game is called {itad.title}.</>}</>
            : view && <>These are prices that this app saw itself, so days without a look can be missing. </>}
          {!connected && <>With your own key for {site}, the app shows the full history. You add it on the Deals tab, under Settings.</>}
          {connected && !itad && !problem && <>IsThereAnyDeal has no history for this game.</>}
        </p>
      )}
    </section>
  )
}

/** What the user would pay, where it is in the same currency as the line. */
function wantedIn({ id }: ChartView, wish: Wish | undefined): number | undefined {
  const { cents, market } = wish?.target ?? {}
  return (market ? id === `steam:${market}` : /^(?:seen|shop):/.test(id)) ? cents : undefined
}

function Chart({ view, range, wanted, ever }: { view: ChartView; range: RangeId; wanted?: number; ever?: { cents: number; on: string } }) {
  const text = useMemo(() => amountIn(view.money), [view])
  const { points, from, to } = useMemo(() => cut(view, range), [view, range])
  const figures = useMemo(() => figuresOf(view), [view])
  /** Every change, and today. */
  const stops = useMemo(() => [...points.map(([t]) => t), ...(points.at(-1)?.[0] === to ? [] : [to])], [points, to])
  const [at, setAt] = useState(stops.length - 1)
  useEffect(() => setAt(stops.length - 1), [stops])
  // Hovering reads any day, and the keys go from change to change.
  const [hovered, setHovered] = useState<number>()
  const t = hovered ?? stops[Math.min(at, stops.length - 1)]!
  const reading = priceAt(points, t) ?? { t, cents: null, discount: 0, shop: '' }

  const lines = [...(ever ? [{ cents: ever.cents, label: 'Lowest ever', kind: 'ever' }] : figures.lowest ? [{ cents: figures.lowest.cents!, label: 'Lowest', kind: 'ever' }] : []), ...(wanted !== undefined ? [{ cents: wanted, label: 'Your price', kind: 'wanted' }] : [])]
  const steps = stepsOf(Math.max(...points.map(([, cents]) => cents ?? 0), ...lines.map(({ cents }) => cents)))
  const top = steps.at(-1) || 1
  const x = (time: number): number => LEFT + (to > from ? (time - from) / (to - from) : 0) * (WIDTH - LEFT - RIGHT)
  const y = (cents: number): number => TOP + (1 - cents / top) * (HEIGHT - TOP - BOTTOM)
  let path = ''
  points.forEach(([start, cents], index) => {
    if (cents === null) return
    const before = points[index - 1]?.[1]
    path += `${before === undefined || before === null ? 'M' : 'L'}${x(start).toFixed(1)} ${y(cents).toFixed(1)}H${x(points[index + 1]?.[0] ?? to).toFixed(1)}`
  })
  const days = (to - from) / DAY_MS
  const dates = Array.from({ length: 4 }, (_, index) => from + ((to - from) * index) / 3)
  const dayText = (time: number): string => new Date(time).toLocaleDateString('en-GB', days > 300 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' })
  const { now, lowest, yearLowest, sales, lastSale } = figures
  const day = (one: { t: number; shop: string }) => `${formatDate(one.t)}${view.best ? `, ${one.shop}` : ''}`

  return (
    <>
      <p className="history-verdict">{verdict(figures, text, view.source === 'seen')}</p>
      <dl>
        {now && <div><dt>Last price</dt><dd>{text(now.cents!)}<small>{view.best ? now.shop : now.discount > 0 ? `${now.discount}% off` : ''}</small></dd></div>}
        {lowest && <div><dt>{ever ? 'Lowest seen here' : 'Lowest ever'}</dt><dd>{text(lowest.cents!)}<small>{day(lowest)}</small></dd></div>}
        {yearLowest && <div><dt>Lowest in 12 months</dt><dd>{text(yearLowest.cents!)}<small>{day(yearLowest)}</small></dd></div>}
        {ever && <div><dt>Lowest ever, from CheapShark</dt><dd>{usd(ever.cents)}<small>{formatDate(ever.on)}</small></dd></div>}
        {sales !== undefined && view.source === 'itad' && <div><dt>Sales in 12 months</dt><dd>{sales}{lastSale !== undefined && <small>last one ended {formatDate(lastSale)}</small>}</dd></div>}
      </dl>
      {days < 1 ? <p>The app saw this game for the first time today. The chart starts tomorrow, and grows each time the app looks at the price.</p> : (
        <div className="chart">
          <p className="chart-reading" aria-hidden="true"><strong>{reading.cents === null ? 'Not for sale' : text(reading.cents)}</strong> {reading.cents !== null && [reading.shop, reading.discount > 0 && `${reading.discount}% off`].filter(Boolean).join(', ')}<span>{formatDate(reading.t)}</span></p>
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} role="img" aria-label={summary(view, range, text)}
            onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); const part = (((event.clientX - box.left) / box.width) * WIDTH - LEFT) / (WIDTH - LEFT - RIGHT); setHovered(from + Math.min(1, Math.max(0, part)) * (to - from)) }}
            onPointerLeave={() => setHovered(undefined)}>
            {steps.map((cents) => <g key={cents}><line className="grid" x1={LEFT} x2={WIDTH - RIGHT} y1={y(cents)} y2={y(cents)} /><text x={LEFT - 6} y={y(cents) + 4} textAnchor="end">{cents === 0 ? '0' : text(cents)}</text></g>)}
            {dates.map((time, index) => <text key={time} x={x(time)} y={HEIGHT - 6} textAnchor={index === 0 ? 'start' : index === 3 ? 'end' : 'middle'}>{dayText(time)}</text>)}
            {lines.map(({ cents, kind }) => <line key={kind} className={kind} x1={LEFT} x2={WIDTH - RIGHT} y1={y(cents)} y2={y(cents)} />)}
            <path className="price-line" d={path} />
            <line className="cursor" x1={x(t)} x2={x(t)} y1={TOP} y2={HEIGHT - BOTTOM} />
            {reading.cents !== null && <circle cx={x(t)} cy={y(reading.cents)} r="4" />}
          </svg>
          <input type="range" min={0} max={stops.length - 1} step={1} value={Math.min(at, stops.length - 1)} disabled={stops.length < 2} aria-label="Point in time" aria-valuetext={readingText(priceAt(points, stops[Math.min(at, stops.length - 1)]!) ?? reading, text)} onChange={({ target }) => { setHovered(undefined); setAt(Number(target.value)) }} />
          <p className="chart-key">{lines.map(({ kind, label, cents }) => <span key={kind} className={kind}><i />{label}, {text(cents)}</span>)}</p>
        </div>
      )}
    </>
  )
}
