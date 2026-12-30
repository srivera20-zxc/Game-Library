export interface GridLayout {
  columns: number
  tileWidth: number
  rowHeight: number
}

export const GAP = 20
const CAPTION = 52
const LIST_ROW = 56

/** How large the covers are compared to the usual size, from the most games in view to the fewest. */
export const TILE_SCALES = [0.55, 0.75, 1, 1.35, 1.8] as const
export const USUAL_SCALE = 2

/** `scale`: a place in TILE_SCALES. */
export function gridLayout(width: number, scale = USUAL_SCALE): GridLayout {
  const target = (width >= 1700 ? 200 : width >= 1000 ? 172 : 148) * (TILE_SCALES[scale] ?? 1)
  const columns = Math.max(1, Math.floor((width + GAP) / (target + GAP)))
  const tileWidth = Math.max(0, (width - GAP * (columns - 1)) / columns)
  return { columns, tileWidth, rowHeight: Math.round(tileWidth * 1.5) + CAPTION + GAP }
}

/** The covers keep the size they have without the side panel when one row of them still fits. `full`: the width without the panel. */
export function gridBesidePanel(width: number, full: number, count: number, scale?: number): GridLayout {
  const usual = gridLayout(full, scale)
  const fits = count * (usual.tileWidth + GAP) - GAP <= width
  return full > width && fits ? { ...usual, columns: Math.floor((width + GAP) / (usual.tileWidth + GAP)) } : gridLayout(width, scale)
}

export const listLayout = (width: number): GridLayout => ({ columns: 1, tileWidth: width, rowHeight: LIST_ROW })

const OVERSCAN = 2

/** Rows to draw. `keep` stays drawn even off screen, so scrolling never drops keyboard focus. */
export function visibleRows(
  scrollTop: number,
  viewport: number,
  rowHeight: number,
  rowCount: number,
  keep: number
): number[] {
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - OVERSCAN)
  const last = Math.min(rowCount - 1, Math.ceil((scrollTop + viewport) / rowHeight) + OVERSCAN)
  const rows: number[] = []
  for (let row = first; row <= last; row++) rows.push(row)
  if (keep >= 0 && keep < rowCount && (keep < first || keep > last)) rows.push(keep)
  return rows
}

/** The game that marks where the user is, and how far its row is scrolled past the top. */
export interface Place {
  id: string
  offset: number
}

/** Marks a game mid-row, which takes the most changes above it before it moves to another row. */
export function placeAt(ids: string[], scrollTop: number, rowHeight: number, columns: number): Place | undefined {
  const row = Math.floor(scrollTop / rowHeight)
  const id = ids[Math.min(row * columns + Math.floor(columns / 2), ids.length - 1)]
  return id === undefined ? undefined : { id, offset: scrollTop - row * rowHeight }
}

/**
 * Where to scroll so the marked game keeps its height on screen after the list changed.
 * If it is gone, the next game that is still listed takes over.
 */
export function followPlace(place: Place, before: string[], after: string[], rowHeight: number, columns: number): { place: Place; scrollTop: number } | undefined {
  const positions = new Map(after.map((id, index) => [id, index]))
  for (let index = Math.max(0, before.indexOf(place.id)); index < before.length; index++) {
    const id = before[index]!
    const next = positions.get(id)
    if (next !== undefined) return { place: { ...place, id }, scrollTop: Math.floor(next / columns) * rowHeight + place.offset }
  }
  return undefined
}

/** The index a key moves to, or undefined when the key is not a movement key. */
export function moveIndex(
  key: string,
  index: number,
  count: number,
  columns: number,
  rowsPerPage: number
): number | undefined {
  const steps: Record<string, number> = {
    ArrowRight: 1,
    ArrowLeft: -1,
    ArrowDown: columns,
    ArrowUp: -columns,
    PageDown: columns * rowsPerPage,
    PageUp: -columns * rowsPerPage,
    Home: -count,
    End: count
  }
  const step = steps[key]
  if (step === undefined || count === 0) return undefined
  const next = index + step
  // Down from a full row above a short last row lands on the last game instead of sticking.
  if (key === 'ArrowDown' && next >= count) {
    const lastRow = Math.floor((count - 1) / columns)
    return Math.floor(index / columns) < lastRow ? count - 1 : index
  }
  if (key === 'ArrowUp' && next < 0) return index
  return Math.min(count - 1, Math.max(0, next))
}
