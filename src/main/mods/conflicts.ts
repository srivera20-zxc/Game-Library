import type { ModConflict, ModShare } from '../../shared/mods'
import { keyOf } from './names'
import type { SavedMod } from './record'

/** Which mods have the same files, and who wins them. Mods are in order, and the last one wins. */

/** By file, the places of the mods in the list that have it, for files that more than one has. */
function shared(mods: SavedMod[]): Map<string, { at: number; hash: string; path: string }[]> {
  const files = new Map<string, { at: number; hash: string; path: string }[]>()
  mods.forEach((mod, at) => {
    for (const { path, hash } of mod.files) {
      const key = keyOf(path)
      const known = files.get(key)
      if (known) known.push({ at, hash, path })
      else files.set(key, [{ at, hash, path }])
    }
  })
  for (const [key, all] of files) if (all.length < 2) files.delete(key)
  return files
}

/** Every pair with some of the same files, by the places of the two. */
function pairs(mods: SavedMod[]): Map<string, { low: number; high: number; files: { path: string; same: boolean; last: number }[] }> {
  const found = new Map<string, { low: number; high: number; files: { path: string; same: boolean; last: number }[] }>()
  for (const all of shared(mods).values()) {
    const last = all.findLast(({ at }) => mods[at]!.on)?.at ?? -1
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const [low, high] = [all[i]!, all[j]!]
        const id = `${low.at} ${high.at}`
        const pair = found.get(id) ?? { low: low.at, high: high.at, files: [] }
        pair.files.push({ path: high.path, same: low.hash === high.hash, last })
        found.set(id, pair)
      }
    }
  }
  return found
}

/** The other mods with some of the same files, for each mod. */
export function sharesOf(mods: SavedMod[]): Map<string, ModShare[]> {
  const shares = new Map<string, ModShare[]>(mods.map(({ id }) => [id, []]))
  for (const { low, high, files } of pairs(mods).values()) {
    const same = files.filter((file) => file.same).length
    const share = (other: SavedMod, wins: boolean): ModShare => ({ id: other.id, name: other.name, files: files.length, same, wins, on: other.on })
    shares.get(mods[low]!.id)!.push(share(mods[high]!, false))
    shares.get(mods[high]!.id)!.push(share(mods[low]!, true))
  }
  return shares
}

/** Mods that are on for nothing: others win every file of them, and at least one of those is not the same. */
export function unusedOf(mods: SavedMod[]): Set<string> {
  const lost = new Map<string, { lost: number; differ: number }>()
  for (const all of shared(mods).values()) {
    const on = all.filter(({ at }) => mods[at]!.on)
    const winner = on.at(-1)
    for (const { at, hash } of on.slice(0, -1)) {
      const { id } = mods[at]!
      const now = lost.get(id) ?? { lost: 0, differ: 0 }
      lost.set(id, { lost: now.lost + 1, differ: now.differ + (hash === winner!.hash ? 0 : 1) })
    }
  }
  return new Set(mods.filter((mod) => mod.files.length > 0 && lost.get(mod.id)?.lost === mod.files.length && lost.get(mod.id)!.differ > 0).map(({ id }) => id))
}

const MOST_FILES = 200
const MOST_PAIRS = 400

/** What the mods that are on do to each other. Those where it matters come first. */
export function conflictsOf(mods: SavedMod[]): ModConflict[] {
  const on = mods.filter((mod) => mod.on)
  const name = ({ id, name }: SavedMod): ModConflict['winner'] => ({ id, name })
  return [...pairs(on).values()].map(({ low, high, files }): ModConflict => ({
    winner: name(on[high]!), loser: name(on[low]!), total: files.length, differ: files.filter(({ same }) => !same).length,
    files: files.toSorted((a, b) => Number(a.same) - Number(b.same) || a.path.localeCompare(b.path)).slice(0, MOST_FILES).map(({ path, same, last }) => ({ path, ...(same && { same: true as const }), ...(last !== high && { final: on[last]!.name }) }))
  })).sort((a, b) => b.differ - a.differ || b.total - a.total).slice(0, MOST_PAIRS)
}

/** Which mod comes later, for every pair that is on and has a file that differs. */
function winnersIn(mods: SavedMod[]): Map<string, { winner: string; loser: string }> {
  return new Map([...pairs(mods.filter(({ on }) => on)).values()].filter(({ files }) => files.some(({ same }) => !same)).map(({ low, high }) => {
    const on = mods.filter((mod) => mod.on)
    const [a, b] = [on[low]!.id, on[high]!.id]
    return [[a, b].sort().join(' '), { winner: b, loser: a }]
  }))
}

/** Puts `winner` after `loser` by moving the one of them that changes less for other mods. `also`: other pairs that turn around with it. */
export function letWin(mods: SavedMod[], winner: string, loser: string): { mods: SavedMod[]; also: string[] } | undefined {
  const [from, to] = [mods.findIndex(({ id }) => id === winner), mods.findIndex(({ id }) => id === loser)]
  if (from < 0 || to < 0 || from === to) return undefined
  if (from > to) return { mods, also: [] }
  const before = winnersIn(mods)
  const nameOf = (id: string): string => mods.find((mod) => mod.id === id)!.name
  const tried = [[from, to], [to, from]].map(([at, goal]) => {
    const next = mods.toSpliced(at!, 1)
    next.splice(goal!, 0, mods[at!]!)
    const also = [...winnersIn(next)].filter(([pair, now]) => before.get(pair)!.winner !== now.winner && !(now.winner === winner && now.loser === loser)).map(([, now]) => `${nameOf(now.winner)} now wins over ${nameOf(now.loser)}`)
    return { mods: next, also }
  })
  return tried[0]!.also.length <= tried[1]!.also.length ? tried[0] : tried[1]
}
