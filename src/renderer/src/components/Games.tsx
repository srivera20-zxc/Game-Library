import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { Game } from '../../../shared/types'
import { formatLastPlayed, formatPlaytime, formatSize, gameCount, NOT_AVAILABLE, storeLabel } from '../format'
import { naturalSort, NOTHING_SELECTED, selectRange, toggleGame, type Selection, type Sort, type SortKey, type UserData } from '../library'
import { GAP, gridLayout, listLayout, followPlace, moveIndex, placeAt, visibleRows, type Place } from '../windowing'
import { Cover } from './Cover'
import { Icon } from './Icon'
import type { Anchor } from './Popup'

const COLUMNS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'Name' },
  { key: 'playtime', label: 'Playtime' },
  { key: 'lastPlayed', label: 'Last played' },
  { key: 'size', label: 'Size' }
]

interface Props {
  label: string
  /** A change here scrolls back to the top. */
  resetKey: string
  games: Game[]
  userData: UserData
  /** The games that start with HDR. */
  withHdr: ReadonlySet<string>
  layout: 'grid' | 'list'
  coverSize: number
  sort: Sort
  now: number
  openId: string | undefined
  /** Undefined unless the user is selecting several games, when a click selects instead of opening. */
  selection: Selection | undefined
  onSelection: (selection: Selection) => void
  onMenu: (game: Game, anchor: Anchor) => void
  onSort: (sort: Sort) => void
  onOpen: (id: string) => void
  onFavourite: (game: Game) => void
}

export function Games({ label, resetKey, games, userData, withHdr, layout, coverSize, sort, now, openId, selection, onSelection, onMenu, onSort, onOpen, onFavourite }: Props) {
  const scroller = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const [scrollTop, setScrollTop] = useState(0)
  const [activeId, setActiveId] = useState(openId)
  const moveFocus = useRef(false)

  const list = layout === 'list'
  const { columns, tileWidth, rowHeight } = list ? listLayout(box.width) : gridLayout(box.width, coverSize)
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

  const lastReset = useRef(resetKey)
  useLayoutEffect(() => {
    if (lastReset.current === resetKey) return
    lastReset.current = resetKey
    scroller.current!.scrollTop = 0
    // The scroll event comes a frame later, which would leave the grid blank until then.
    setScrollTop(0)
    setActiveId(undefined)
  }, [resetKey])

  // The marked game stays the same until the user scrolls. Choosing a new one per update would drift.
  const place = useRef<Place>(undefined)
  const ownScroll = useRef(0)
  const drawn = useRef({ games, columns, resetKey })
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
    const next = mark && followPlace(mark, idsBefore, games.map((game) => game.id), rowHeight, columns)
    if (!next) return
    const view = scroller.current!
    view.scrollTop = next.scrollTop
    place.current = next.place
    ownScroll.current = view.scrollTop
    setScrollTop(view.scrollTop)
  })
  const onScroll = () => {
    const top = scroller.current!.scrollTop
    if (Math.abs(top - ownScroll.current) > 1) {
      place.current = undefined
      ownScroll.current = -1
    }
    setScrollTop(top)
  }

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
  revealActive.current = () => { if (activeId) reveal(activeRow) }
  useLayoutEffect(() => revealActive.current(), [columns, rowHeight])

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

  const cellProps = (game: Game, index: number) => ({
    'data-active': index === active,
    'aria-selected': selection ? selection.ids.has(game.id) : game.id === openId,
    tabIndex: index === active ? 0 : -1,
    onClick: (event: React.MouseEvent) => {
      setActiveId(game.id)
      if (selection || event.ctrlKey || event.metaKey || event.shiftKey) select(game.id, event.shiftKey)
      else onOpen(game.id)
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
    <div key={game.id} role="gridcell" className="tile" style={{ width: tileWidth }} aria-label={`${game.title}, ${storeLabel(game)}${game.installed ? ', installed' : ''}${finished(game) ? ', finished' : ''}${withHdr.has(game.id) ? ', starts with HDR' : ''}`} {...cellProps(game, index)}>
      <div className="tile-cover">
        <Cover game={game} />
        {tick}
        {favourite(game, index)}
        {finished(game) && <span className="finished"><Icon name="flag" />Finished</span>}
        {hdrMark(game)}
      </div>
      <div className="tile-title" title={game.title}>{game.title}</div>
      <div className="tile-meta">
        <span className="badge">{storeLabel(game)}</span>
        {game.installed && <span className="installed"><Icon name="check" />Installed</span>}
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
        {game.installed && <span className="installed"><Icon name="check" /><span>Installed</span></span>}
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
