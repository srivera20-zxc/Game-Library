/** Where the reel starts and stops. Some covers before and after fill the sides. */
export const REEL = { start: 3, stop: 34, length: 38 } as const

type Random = () => number
const oneOf = <T>(items: readonly T[], random: Random): T => items[Math.floor(random() * items.length)]!

/** Shows every game once before any comes back. `drawn`: the games so far, the latest last. */
export function draw(ids: readonly string[], drawn: readonly string[], random: Random = Math.random): { id: string; drawn: string[] } {
  const fresh = ids.filter((id) => !drawn.includes(id))
  const last = drawn.at(-1)
  // A new round does not begin with the game that ended the one before.
  const from = fresh.length > 0 ? fresh : ids.length > 1 ? ids.filter((id) => id !== last) : ids
  const id = oneOf(from, random)
  return { id, drawn: fresh.length > 0 ? [...drawn, id] : [id] }
}

/** The covers that go by, with `id` where the reel stops and `from` where it starts. No cover is next to itself when there are others. */
export function reelOf(ids: readonly string[], id: string, from: string | undefined, random: Random = Math.random): string[] {
  const fixed = new Map<number, string>([[REEL.stop, id], ...(from === undefined ? [] : [[REEL.start, from] as const])])
  const reel: string[] = []
  for (let at = 0; at < REEL.length; at++) {
    const besides = ids.filter((other) => other !== reel[at - 1] && other !== fixed.get(at + 1))
    reel.push(fixed.get(at) ?? oneOf(besides.length > 0 ? besides : ids, random))
  }
  return reel
}
