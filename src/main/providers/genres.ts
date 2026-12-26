/** Genres the stores spell differently, by lower-case name. An empty name says nothing about a game. */
const SPELLING: Record<string, string> = {
  rpg: 'Role-playing',
  'role playing': 'Role-playing',
  'action & adventure': 'Action-Adventure',
  'multi-player online battle arena': 'MOBA',
  'first person': 'First-Person',
  'rogue-lite': 'Roguelite',
  'party game': 'Party',
  word: 'Word Game',
  other: '',
  classics: '',
  tools: ''
}
const MOST_GENRES = 5

/** A specific genre also counts as its broader one, so a rule for Role-playing finds an Action RPG. */
const BROADER: [RegExp, string[]][] = [
  [/RPG$/, ['Role-playing']],
  [/Shooter$|^FPS$|^Shoot 'Em Up$/, ['Shooter']],
  [/^Action-Adventure$/, ['Action', 'Adventure']],
  [/^Action (?:Roguelike|RTS|RPG)$/, ['Action']],
  [/Platformer$/, ['Platformer']],
  [/ Horror$/, ['Horror']],
  [/ Roguelike$/, ['Roguelike']]
]

/** Most relevant first. Returns undefined when nothing is left. */
export function tidyGenres(names: string[]): string[] | undefined {
  const tidy = names.map((name) => SPELLING[name.toLowerCase()] ?? name).filter(Boolean)
  const named = [...new Set(tidy)].slice(0, MOST_GENRES)
  const broader = named.flatMap((name) => BROADER.flatMap(([pattern, genres]) => (pattern.test(name) ? genres : [])))
  const genres = [...new Set([...named, ...broader])]
  return genres.length > 0 ? genres : undefined
}

/**
 * Steam's tags also cover moods, features and content warnings, and its public list does not say which is which.
 * These are the ones that name a kind of game.
 */
const STEAM_GENRES = new Set(
  `Action|Adventure|Casual|Experimental|Puzzle|Racing|RPG|Simulation|Sports|Strategy|Tabletop|Indie|Horror|Survival
  Survival Horror|Psychological Horror|Shooter|FPS|Third-Person Shooter|Top-Down Shooter|Twin Stick Shooter|Arena Shooter
  Boomer Shooter|Hero Shooter|Extraction Shooter|Looter Shooter|On-Rails Shooter|Shoot 'Em Up|Bullet Hell|Battle Royale
  Action-Adventure|Action Roguelike|Action RPG|Action RTS|Hack and Slash|Character Action Game|Spectacle fighter|Beat 'em up
  Fighting|2D Fighter|3D Fighter|Souls-like|Stealth|Arcade|Platformer|2D Platformer|3D Platformer|Precision Platformer
  Puzzle Platformer|Side Scroller|Runner|Metroidvania|Open World|Open World Survival Craft|Sandbox|Exploration
  Walking Simulator|Point & Click|Hidden Object|Visual Novel|Interactive Fiction|Choose Your Own Adventure|Dating Sim
  Mystery Dungeon|Dungeon Crawler|Roguelike|Roguelite|Traditional Roguelike|Roguelike Deckbuilder|Deckbuilding|Card Game
  Card Battler|Trading Card Game|Board Game|Solitaire|CRPG|JRPG|MMORPG|Party-Based RPG|Tactical RPG|Strategy RPG
  Massively Multiplayer|MOBA|RTS|Real Time Tactics|Turn-Based Strategy|Turn-Based Tactics|Grand Strategy|4X|Wargame
  Tower Defense|Auto Battler|God Game|City Builder|Colony Sim|Base Building|Management|Farming Sim|Life Sim|Space Sim
  Automobile Sim|Job Simulator|Political Sim|Immersive Sim|Medical Sim|Hobby Sim|Shop Keeper|Creature Collector|Automation
  Clicker|Idler|Match 3|Word Game|Trivia|Typing|Rhythm|Party Game|Party|Social Deduction|Time Management|Combat Racing
  Flight|Baseball|Basketball|Boxing|Bowling|Cycling|Football (Soccer)|Football (American)|Golf|Hockey|Mini Golf|Pool|Rugby
  Skateboarding|Skating|Skiing|Snowboarding|Tennis|Volleyball|Wrestling|Pinball|Escape Room|Cricket`.split(/\||\n\s*/)
)
/** Below this share of a game's strongest genre, a tag is the opinion of a few players. */
const MIN_SHARE = 0.2

export interface SteamTag {
  id: number
  /** How many players chose it. */
  weight: number
}

export function steamGenres(tags: SteamTag[], names: ReadonlyMap<number, string>): string[] | undefined {
  const known = tags
    .flatMap(({ id, weight }) => {
      const name = names.get(id)
      return name && STEAM_GENRES.has(name) ? [{ name, weight }] : []
    })
    .sort((a, b) => b.weight - a.weight)
  const strongest = known[0]?.weight ?? 0
  return tidyGenres(known.filter(({ weight }) => weight >= strongest * MIN_SHARE).map(({ name }) => name))
}
