import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Game } from '../../../shared/types'
import { formatLastPlayed, formatPlaytime, formatSize, gameCount, NOT_AVAILABLE, storeLabel } from '../format'
import { naturalSort, NOTHING_SELECTED, selectRange, toggleGame, type Selection, type Sort, type SortKey, type UserData } from '../library'
import { followMiddleButton } from '../middle-button'
import { GAP, gridLayout, listLayout, followPlace, moveIndex, placeAt, TILE_SCALES, visibleRows, type Place } from '../windowing'
import { gameAt, placeUnder, wheelSteps, type Held, type WheelInput } from '../zoom'
import { Cover } from './Cover'
import { Icon } from './Icon'
import type { Anchor } from './Popup'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'playtime', label: 'Playtime' },
  { key: 'lastPlayed', label: 'Last played' },
  { key: 'size', label: 'Size' }
]

const AFTER_SCROLL_MS = 150
/** At least as long as in shine.css. */
const FADE_MS = 300

interface Props {
  label: string
  /** A change here scrolls back to the top. */
  resetKey: string
  games: Game[]
  userData: UserData
  /** The games that start with HDR. */
  withHdr: ReadonlySet<string>
  /** The games that are open now. */
  running: ReadonlySet<string>
  layout: 'grid' | 'list'
  coverSize: number
  onCoverSize: (size: number) => void
  sort: Sort
  now: number
  openId: string | undefined
  /** Undefined unless the user is selecting several games, when a click selects instead of opening. */
  selection: Selection | undefined
  onSelection: (selection: Selection) => void
  onMenu: (game: Game, anchor: Anchor) => void
  onSort: (sort: Sort) => void
  onOpen: (id: string) => void
  /** A double click. */
  onPlay: (game: Game) => void
  onFavourite: (game: Game) => void
  /** Missing where a middle click does nothing. */
  onMiddleClick?: (game: Game) => void
}

export function Installed({ game, running }: { game: Game; running: boolean }) {
  if (running) return <span className="installed running"><Icon name="play" /><span>Running</span></span>
  return game.installed && <span className="installed"><Icon name="check" /><span>Installed</span></span>
}

export function Games({ label, resetKey, games, userData, withHdr, running, layout, coverSize, onCoverSize, sort, now, openId, selection, onSelection, onMenu, onSort, onOpen, onPlay, onFavourite, onMiddleClick }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [scrollTop, setScrollTop] = useState(0)
  const [activeId, setActiveId] = useState(openId)
  const moveFocus = useRef(false)
  const stopMiddle = useRef<() => void>(undefined)
  useEffect(() => () => stopMiddle.current?.(), [])

  const list = layout === 'list'
  const tiles = list ? listLayout(box.width) : gridLayout(box.width, coverSize)
  const { columns, tileWidth, rowHeight } = tiles
  const rowCount = Math.ceil(games.length / columns)
  const active = Math.max(0, games.findIndex((game) => game.id === activeId))
  const activeRow = Math.floor(active / columns)

  useLayoutEffect(() => {
    const measure = () => setBox({ width: canvas.current!.clientWidth, height: scroller.current!.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [])

  /** The game under the pointer when Ctrl and the wheel last changed the size. `waiting` until the new size is drawn. */
  const zoom = useRef<Held & { x: number; y: number; waiting: boolean }>(undefined)

  const lastReset = useRef(resetKey)
  useLayoutEffect(() => {
    if (lastReset.current === resetKey) return
    lastReset.current = resetKey
    zoom.current = undefined
    scroller.current!.scrollTop = 0
    // The scroll event comes a frame later, which would leave the grid blank until then.
    setScrollTop(0)
    setActiveId(undefined)
  }, [resetKey])

  // The marked game stays the same until the user scrolls. Choosing a new one per update would drift.
  const place = useRef<Place>(undefined)
  const ownScroll = useRef(0)
  const drawn = useRef({ games, columns, resetKey })
  const scrollToPlace = (next: ReturnType<typeof followPlace>) => {
    if (!next) return
    const view = scroller.current!
    view.scrollTop = next.scrollTop
    place.current = next.place
    ownScroll.current = view.scrollTop
    setScrollTop(view.scrollTop)
  }
  useLayoutEffect(() => {
    const before = drawn.current
    drawn.current = { games, columns, resetKey }
    if (before.columns !== columns || before.resetKey !== resetKey) {
      place.current = undefined
      return
    }
    if (before.games === games || scrollTop === 0) return
    const idsBefore = before.games.map((game) => game.id)
    const mark = place.current ?? placeAt(idsBefore, scrollTop, rowHeight, columns)
    scrollToPlace(mark && followPlace(mark, idsBefore, games.map((game) => game.id), rowHeight, columns))
  })

  // The cover that shines, and the pointer on it. Kept out of the state, so that moving the pointer draws no games again.
  const lit = useRef<{ tile: HTMLElement; box?: DOMRect; x: number; y: number }>(undefined)
  const glowFrame = useRef(0)
  const scrolledAt = useRef(-AFTER_SCROLL_MS)
  const unlight = () => {
    const tile = lit.current?.tile
    if (!tile) return
    lit.current = undefined
    tile.dataset.lit = 'fading'
    setTimeout(() => { if (tile.dataset.lit === 'fading') delete tile.dataset.lit }, FADE_MS)
  }
  const moveGlow = () => {
    glowFrame.current = 0
    if (!lit.current) return
    const { tile, x, y } = lit.current
    const { left, top } = (lit.current.box ??= tile.getBoundingClientRect())
    tile.querySelector<HTMLElement>('.shine > span')!.style.transform = `translate(${x - left}px, ${y - top}px)`
  }
  // The covers may have moved.
  useLayoutEffect(() => { if (lit.current) lit.current.box = undefined })
  const onMouseMove = ({ target, clientX: x, clientY: y }: React.MouseEvent) => {
    // Covers that pass under the pointer stay dark, so that scrolling costs nothing more.
    if (performance.now() - scrolledAt.current < AFTER_SCROLL_MS) return
    const tile = (target as Element).closest<HTMLElement>('.tile')
    // Nothing moves here while a game is in front.
    if (!tile || (running.size > 0 && !document.hasFocus())) return unlight()
    if (lit.current?.tile !== tile) {
      unlight()
      tile.dataset.lit = 'on'
    }
    lit.current = { ...lit.current, tile, x, y }
    // A fast mouse moves several times in one frame.
    glowFrame.current ||= requestAnimationFrame(moveGlow)
  }

  const onScroll = () => {
    unlight()
    scrolledAt.current = performance.now()
    const top = scroller.current!.scrollTop
    if (Math.abs(top - ownScroll.current) > 1) {
      place.current = undefined
      zoom.current = undefined
      ownScroll.current = -1
    }
    setScrollTop(top)
  }

  const onWheel = (event: WheelEvent & WheelInput, takeStep: (event: WheelInput) => number) => {
    if (!event.ctrlKey) return
    event.preventDefault()
    if (list) return
    const size = Math.max(0, Math.min(TILE_SCALES.length - 1, coverSize + takeStep(event)))
    if (size === coverSize) return
    const { left, top } = canvas.current!.getBoundingClientRect()
    const { clientX: x, clientY: y } = event
    const last = zoom.current
    // While the pointer rests, every step holds the same game, so going back returns to where it was.
    const resting = last?.x === x && last.y === y && games.some((game) => game.id === last.id)
    const held = resting ? last : gameAt(games.map((game) => game.id), x - left, y - top, tiles)
    if (held) zoom.current = { ...held, x, y, waiting: true }
    onCoverSize(size)
  }
  const latestWheel = useRef(onWheel)
  latestWheel.current = onWheel
  useEffect(() => {
    const view = scroller.current!
    const steps = wheelSteps()
    const listener = (event: WheelEvent) => latestWheel.current(event as WheelEvent & WheelInput, steps)
    // React's own wheel listeners are passive, so they cannot stop the page from zooming.
    view.addEventListener('wheel', listener, { passive: false })
    return () => view.removeEventListener('wheel', listener)
  }, [])

  const reveal = useCallback((row: number) => {
    const view = scroller.current!
    const top = canvas.current!.offsetTop + row * rowHeight
    // The list has a sticky header, which covers the top of the scroll area.
    const covered = list ? 40 : GAP
    if (top < view.scrollTop + covered) view.scrollTop = top - covered
    else if (top + rowHeight > view.scrollTop + view.clientHeight) view.scrollTop = top + rowHeight - view.clientHeight
  }, [rowHeight, list])

  // Opening the panel narrows the grid. Keep the chosen game on screen when the rows change.
  const revealActive = useRef(() => {})
  revealActive.current = () => {
    const held = zoom.current
    if (!held?.waiting) {
      if (activeId) reveal(activeRow)
      return
    }
    const ids = games.map((game) => game.id)
    const height = held.y - scroller.current!.getBoundingClientRect().top - canvas.current!.offsetTop
    scrollToPlace(followPlace(placeUnder(held, height, rowHeight), ids, ids, rowHeight, columns))
  }
  useLayoutEffect(() => revealActive.current(), [columns, rowHeight])
  useLayoutEffect(() => { if (zoom.current) zoom.current.waiting = false }, [coverSize])

  useLayoutEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    reveal(activeRow)
    canvas.current!.querySelector<HTMLElement>('[data-active="true"]')?.focus({ preventScroll: true })
  })

  const select = (id: string, range: boolean) => {
    const current = selection ?? NOTHING_SELECTED
    onSelection(range ? selectRange(current, games.map((game) => game.id), activeId ?? id, id) : toggleGame(current, id))
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    const onGame = event.target instanceof HTMLElement && event.target.dataset.active !== undefined
    if (!onGame || event.altKey || event.metaKey) return
    if (event.key === ' ' && (selection || event.ctrlKey || event.shiftKey)) {
      event.preventDefault()
      select(games[active]!.id, event.shiftKey)
      return
    }
    if (event.ctrlKey) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onOpen(games[active]!.id)
      return
    }
    const next = moveIndex(event.key, active, games.length, columns, Math.max(1, Math.floor(box.height / rowHeight)))
    if (next === undefined) return
    event.preventDefault()
    moveFocus.current = true
    setActiveId(games[next]!.id)
    if (event.shiftKey) {
      onSelection(selectRange(selection ?? NOTHING_SELECTED, games.map((game) => game.id), games[active]!.id, games[next]!.id))
    } else if (openId) onOpen(games[next]!.id)
  }

  // The first click opens the details, which moves the games. So the second one can land on another game or on a button.
  const firstClick = useRef<Game>(undefined)
  const play = useRef(onPlay)
  play.current = onPlay
  useEffect(() => {
    const listener = (event: MouseEvent) => {
      if (event.detail < 2) firstClick.current = undefined
      else if (firstClick.current) {
        event.preventDefault()
        event.stopPropagation()
        if (event.detail === 2) play.current(firstClick.current)
      }
    }
    window.addEventListener('click', listener, true)
    return () => window.removeEventListener('click', listener, true)
  }, [])

  const cellProps = (game: Game, index: number) => ({
    'data-active': index === active,
    'aria-selected': selection ? selection.ids.has(game.id) : game.id === openId,
    tabIndex: index === active ? 0 : -1,
    onClick: (event: React.MouseEvent) => {
      setActiveId(game.id)
      if (selection || event.ctrlKey || event.metaKey || event.shiftKey) select(game.id, event.shiftKey)
      else {
        if (event.detail === 1) firstClick.current = game
        onOpen(game.id)
      }
    },
    onMouseDown: (event: React.MouseEvent) => {
      if (event.button !== 1 || !onMiddleClick) return
      // The browser's own scrolling would start here, and take the click.
      event.preventDefault()
      stopMiddle.current?.()
      stopMiddle.current = followMiddleButton(scroller.current!, event, () => onMiddleClick(game))
    },
    onContextMenu: (event: React.MouseEvent) => {
      event.preventDefault()
      setActiveId(game.id)
      const { left, top, width, height } = event.currentTarget.getBoundingClientRect()
      // The menu key reports no pointer position, so the menu opens over the game instead.
      const pointer = event.button === 2
      const x = pointer ? event.clientX : left + width / 4
      const y = pointer ? event.clientY : top + Math.min(height / 3, 60)
      onMenu(game, { left: x, right: x, top: y, bottom: y })
    }
  })
  const finished = (game: Game) => userData[game.id]?.finished === true
  const hdrMark = (game: Game) => withHdr.has(game.id) && <span className="hdr-mark" title="Starts with HDR">HDR</span>
  const tick = selection && <span className="tick"><Icon name="check" /></span>
  const favourite = (game: Game, index: number) => {
    const on = userData[game.id]?.favourite === true
    return (
      <button
        type="button"
        className="favourite"
        aria-pressed={on}
        aria-label={`Favourite ${game.title}`}
        title={on ? 'Remove from favourites' : 'Add to favourites'}
        tabIndex={index === active ? 0 : -1}
        onClick={(event) => { event.stopPropagation(); onFavourite(game) }}
      >
        <Icon name="star" />
      </button>
    )
  }

  const tile = (game: Game, index: number) => (
    <div key={game.id} role="gridcell" className="tile" style={{ width: tileWidth }} aria-label={`${game.title}, ${storeLabel(game)}${running.has(game.id) ? ', running' : game.installed ? ', installed' : ''}${finished(game) ? ', finished' : ''}${withHdr.has(game.id) ? ', starts with HDR' : ''}`} {...cellProps(game, index)}>
      <div className="tile-cover">
        <Cover game={game} />
        <span className="shine"><span /></span>
        {tick}
        {favourite(game, index)}
        {finished(game) && <span className="finished"><Icon name="flag" />Finished</span>}
        {hdrMark(game)}
      </div>
      <div className="tile-title" title={game.title}>{game.title}</div>
      <div className="tile-meta">
        <span className="badge">{storeLabel(game)}</span>
        <Installed game={game} running={running.has(game.id)} />
      </div>
    </div>
  )

  const cell = (text: string, className: string) => (
    <span role="gridcell" className={className}>{text === NOT_AVAILABLE ? <span aria-label={NOT_AVAILABLE} title={NOT_AVAILABLE}>–</span> : text}</span>
  )
  const listRow = (game: Game, index: number) => (
    <>
      <span role="gridcell" className="list-name">
        {tick}
        <Cover game={game} titled={false} />
        <span className="list-title" title={game.title}>{game.title}</span>
        {finished(game) && <span className="finished" title="Finished"><Icon name="flag" /><span>Finished</span></span>}
        {hdrMark(game)}
        <span className="badge">{storeLabel(game)}</span>
        <Installed game={game} running={running.has(game.id)} />
      </span>
      {cell(formatPlaytime(game.playtimeMinutes), 'col-playtime')}
      {cell(formatLastPlayed(game, now), 'col-lastPlayed')}
      {cell(formatSize(game.sizeBytes), 'col-size')}
      <span role="gridcell">{favourite(game, index)}</span>
    </>
  )

  return (
    <div
      ref={scroller}
      className={`games ${list ? 'games-list' : 'games-grid'}`}
      role="grid"
      aria-label={`${label}, ${gameCount(games.length)}`}
      aria-multiselectable={selection !== undefined}
      data-small={(!list && tileWidth < 132) || undefined}
      data-selecting={selection !== undefined || undefined}
      aria-rowcount={rowCount + (list ? 1 : 0)}
      onScroll={onScroll}
      onMouseMove={list ? undefined : onMouseMove}
      onMouseLeave={unlight}
      onKeyDown={onKeyDown}
    >
      {list && (
        <div className="list-header list-row" role="row">
          {COLUMNS.map(({ key, label: text }) => (
            <span key={key} role="columnheader" className={`col-${key}`} aria-sort={sort.key !== key ? 'none' : sort.descending ? 'descending' : 'ascending'}>
              <button type="button" onClick={() => onSort(sort.key === key ? { key, descending: !sort.descending } : naturalSort(key))}>
                {text}
                {sort.key === key && <Icon name="arrow" className={sort.descending ? '' : 'flipped'} />}
              </button>
            </span>
          ))}
          <span role="columnheader"><span className="sr-only">Favourite</span></span>
        </div>
      )}
      <div ref={canvas} className="canvas" role="presentation" style={{ height: rowCount * rowHeight }}>
        {box.width > 0 &&
          visibleRows(scrollTop, box.height, rowHeight, rowCount, activeRow).map((row) => {
            const style = { transform: `translateY(${row * rowHeight}px)`, height: list ? rowHeight : rowHeight - GAP }
            const first = row * columns
            const game = games[first]!
            return list ? (
              <div key={game.id} role="row" aria-rowindex={row + 2} className="row list-row" style={style} {...cellProps(game, first)}>
                {listRow(game, first)}
              </div>
            ) : (
              <div key={row} role="row" aria-rowindex={row + 1} className="row grid-row" style={{ ...style, gap: GAP }}>
                {games.slice(first, first + columns).map((item, i) => tile(item, first + i))}
              </div>
            )
          })}
      </div>
    </div>
  )
}
