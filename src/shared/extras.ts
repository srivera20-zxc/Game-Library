import { normalise } from './collections'
import type { Game, UserGameData } from './types'

/**
 * Titles that end like this belong to programs, bonus content and test versions. Kept short, because a wrong guess
 * takes a game out of sight. The title is normalised, so brackets and hyphens are gone.
 */
const NOT_A_GAME = /(?: (?:benchmark(?: tool)?|bonus content|art ?book|dedicated server|playtest|beta(?: test)?)|\dbeta)$/
/** Without a name before it, the word is the name, as in "The Playtest" or "Alpha & Beta". */
const NO_NAME = /^(?:the|an?|(?:.* )?alpha(?: and)?)?$/

const guesses = new WeakMap<Game, boolean>()

/** Every view and every collection asks this about every game, so each title is worked out once. */
function guess(game: Game): boolean {
  let answer = guesses.get(game)
  if (answer === undefined) {
    const title = normalise(game.title)
    const ending = NOT_A_GAME.exec(title)
    guesses.set(game, (answer = ending !== null && !NO_NAME.test(title.slice(0, ending.index))))
  }
  return answer
}

/** Whether something belongs in Tools and extras instead of with the games. The strongest evidence comes first. */
export function isExtra(game: Game, data: UserGameData | undefined): boolean {
  if (data?.isGame !== undefined) return !data.isGame
  if (data?.favourite || data?.finished || data?.collections?.length) return false
  if (game.kind) return game.kind === 'extra'
  // The Game Pass catalogue lists only games.
  return game.access !== 'gamepass' && guess(game)
}

/** Has its own place, and is in no other view, count or collection. */
export const isSetAside = (game: Game, data: UserGameData | undefined): boolean => data?.hidden === true || isExtra(game, data)
