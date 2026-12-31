/**
 * Stand-in for the main process, for running the interface in an ordinary browser.
 * Development only. Try ?state=first-run|empty|loading|error|notice, ?hdr=on|off|closing|ended|unsupported|unavailable|problem, ?games=2000, ?collections=30, ?sources=fallback|closed|setting|missing|hwinfo|denied|sign-out|failed, ?overlay=none|one|two|starting|waiting|absent|doubtful|closed|refused|restart|fixed|still|lost, ?storage=measuring|waiting|stopped|failed|gone|clean|problem|binfull, ?mods=looking|waiting|none|failed|changed|stuck|badfile|locked|manager, ?saves=first|none|looking|waiting|working|failed|gone|old|over|off|stuck|cloud|refused|same|ask, ?emulators or ?emulators=none|looking|waiting|gone|off|failed|unknown|refused, and ?invented for no real titles.
 */
import { changePassed, changeWishes, isPassChange } from '../../main/deals/wishes'
import type { Wish } from '../../shared/deals'
import { mockDeals, mockWishlist, SAMPLE_RATES } from './mock-deals'
import { mockEmulators } from './mock-emulators'
import { mockMods } from './mock-mods'
import { mockNexus } from './mock-nexus'
import { mockSaves } from './mock-saves'
import { mockAutomations } from './mock-automations'
import { mockLeftovers, mockStorage } from './mock-storage'
import { TRAILER_HOST } from '../../shared/trailers'
import { CLIPS } from './mock-clips'
import { changeGames, createCollection, deleteCollection, dropAutomation, updateCollection, type Change, type UserData } from '../../main/user-data'
import type { GameAnswer, OverlayGame, OverlayState } from '../../shared/overlay'
import type { LiveSources, SourceCheck } from '../../shared/sources'
import type { Collection, CollectionRule, Game, HdrState, LibraryApi, PlayMode, LibrarySnapshot, Result, SteamOption, StoreId, StoreStatus, SyncedStore, UserGameData } from '../../shared/types'

const REAL: [number, string][] = [
  [570, 'Dota 2'], [730, 'Counter-Strike 2'], [620, 'Portal 2'], [400, 'Portal'], [220, 'Half-Life 2'],
  [440, 'Team Fortress 2'], [550, 'Left 4 Dead 2'], [1145360, 'Hades'], [413150, 'Stardew Valley'],
  [367520, 'Hollow Knight'], [292030, 'The Witcher 3: Wild Hunt'], [1086940, "Baldur's Gate 3"],
  [1245620, 'ELDEN RING'], [1091500, 'Cyberpunk 2077'], [105600, 'Terraria'], [504230, 'Celeste'],
  [753640, 'Outer Wilds'], [632470, 'Disco Elysium'], [264710, 'Subnautica'], [646570, 'Slay the Spire'],
  [588650, 'Dead Cells'], [268910, 'Cuphead'], [391540, 'Undertale'], [548430, 'Deep Rock Galactic'],
  [892970, 'Valheim'], [427520, 'Factorio'], [294100, 'RimWorld'], [289070, "Sid Meier's Civilization VI"],
  [271590, 'Grand Theft Auto V'], [1174180, 'Red Dead Redemption 2'], [814380, 'Sekiro: Shadows Die Twice'],
  [374320, 'DARK SOULS III'], [582010, 'Monster Hunter: World'], [105100, 'Lumines'], [48000, 'LIMBO'],
  [304430, 'INSIDE'], [383870, 'Firewatch'], [501300, 'What Remains of Edith Finch'], [972660, 'Spiritfarer'],
  [1332010, 'Stray'], [1794680, 'Vampire Survivors'], [2379780, 'Balatro'], [257850, 'Hyper Light Drifter'],
  [387290, 'Ori and the Blind Forest: Definitive Edition'], [1057090, 'Ori and the Will of the Wisps']
]
/** Genres for the real games above, in the same order. */
const REAL_GENRES = `Strategy,MOBA|Action,Shooter|Puzzle|Puzzle|Action,Shooter|Action,Shooter|Action,Shooter|Action,Roguelite|Role-playing,Farming Sim|Metroidvania
Role-playing,Open World|Role-playing,Strategy|Role-playing,Souls-like|Role-playing,Open World|Sandbox,Survival|Platformer|Adventure,Exploration|Role-playing,Adventure|Survival,Exploration|Strategy,Roguelike Deckbuilder
Action,Roguelite|Platformer,Action|Role-playing,Indie|Action,Shooter|Survival,Sandbox|Simulation,Automation|Simulation,Colony Sim|Strategy,4X|Action,Open World|Action,Open World
Action,Souls-like|Role-playing,Souls-like|Action,Role-playing|Puzzle|Platformer,Puzzle|Platformer,Puzzle|Adventure,Walking Simulator|Adventure,Walking Simulator|Adventure,Management|Adventure
Action,Roguelite|Strategy,Card Game|Action,Role-playing|Platformer,Metroidvania|Platformer,Metroidvania`.split(/\||\n/).map((names) => names.split(','))
/** Player modes and indie for the real games above, in the same order: s single, m multiplayer, c co-op, l couch, i indie, n not indie. */
const REAL_PLAY = `mcn|mn|smcln|sn|sn|mn|smcn|si|smcli|si|sn|smcn|smcn|sn|smci|si|si|si|sn|si|si|smcli|si|smc|smci|smci|smci|smcln|smcn|smcn|sn|smcn|smcn|s|si|si|si|si|smcli|sn|smcli|si|si|si|si`.split('|')
const PLAY: Record<string, PlayMode> = { s: 'single', m: 'multiplayer', c: 'coop', l: 'couch' }
const GENRES = ['Action', 'Adventure', 'Role-playing', 'Strategy', 'Simulation', 'Puzzle', 'Shooter', 'Racing', 'Sports', 'Platformer', 'Horror', 'Family & kids']
const FIRST = ['Amber', 'Broken', 'Cinder', 'Distant', 'Ember', 'Frozen', 'Hollow', 'Iron', 'Last', 'Midnight', 'Northern', 'Paper', 'Quiet', 'Salt', 'Tidal', 'Wandering']
const SECOND = ['Archive', 'Circuit', 'Crown', 'Divide', 'Expedition', 'Garden', 'Harbour', 'Lantern', 'Meridian', 'Orchard', 'Protocol', 'Railway', 'Signal', 'Station', 'Voyage']
/** Two ways a cover can fail: the server cannot be reached, or it answers 404. */
const OFFLINE = 'https://missing.invalid/cover.jpg'
const NOT_FOUND = 'https://cdn.cloudflare.steamstatic.com/steam/apps/1/library_600x900.jpg'
const GB = 1024 ** 3
const DAY = 86_400_000

/** Repeatable pseudo-random numbers, so every reload shows the same library. */
function random(seed: number): () => number {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

function makeGames(count: number, invented: boolean): Game[] {
  const next = random(7)
  const skipped = invented ? REAL.length : 0
  return Array.from({ length: count }, (_, place): Game => {
    const i = place + skipped
    const real = REAL[i]
    const roll = next()
    const store: StoreId = i < REAL.length ? (i % 7 === 3 ? 'xbox' : i % 5 === 2 ? 'epic' : 'steam') : roll < 0.62 ? 'xbox' : roll < 0.8 ? 'epic' : 'steam'
    const installed = next() < (i < REAL.length ? 0.45 : 0.05)
    const access = store === 'xbox' ? 'gamepass' : installed && next() < 0.15 ? 'local' : 'owned'
    const n = i - REAL.length
    const part = Math.floor(n / (FIRST.length * SECOND.length)) + 1
    const title = real?.[1] ?? `${FIRST[n % 16]} ${SECOND[(n + Math.floor(n / 16)) % 15]}${part > 1 ? ` ${part}` : ''}`
    const known = store !== 'xbox' && access === 'owned' && next() < 0.85
    const minutes = known ? (next() < 0.3 ? 0 : Math.floor(next() ** 3 * 30_000)) : undefined
    const pick = () => GENRES[Math.floor(next() ** 1.5 * GENRES.length)]!
    const genres = REAL_GENRES[i] ?? (next() < 0.8 ? [...new Set([pick(), pick()])] : undefined)
    // The second of these has no data at all, as when a store says nothing.
    const play = REAL_PLAY[i] ?? ['si', '', 's', 'smcn', 'mn', 'smcli', 'sn'][i % 7]!
    const modes = [...play].flatMap((letter) => PLAY[letter] ?? [])
    const art = real && `https://cdn.cloudflare.steamstatic.com/steam/apps/${real[0]}`
    return {
      id: `${store}:${real?.[0] ?? 900_000 + i}`,
      store,
      storeGameId: String(real?.[0] ?? 900_000 + i),
      title: n === 4 ? 'The Extraordinarily Long and Winding Chronicle of the Wandering Lighthouse Keeper: Anniversary Edition' : title,
      access,
      installed,
      installPath: installed ? `D:\\Games\\${title.replace(/[^\w ]/g, '')}` : undefined,
      sizeBytes: installed ? Math.floor((0.2 + next() ** 2 * 140) * GB) : undefined,
      playtimeMinutes: minutes,
      lastPlayedAt: (minutes || (installed && store === 'xbox')) ? new Date(Date.now() - Math.floor(next() ** 2 * 900) * DAY).toISOString() : undefined,
      coverUrl: art ? `${art}/library_600x900.jpg` : n % 9 === 0 ? (n % 2 ? OFFLINE : NOT_FOUND) : undefined,
      heroUrl: art && `${art}/library_hero.jpg`,
      genres,
      modes: modes.length > 0 ? modes : undefined,
      released: i % 7 === 1 ? undefined : new Date(Date.UTC(2004 + (i % 22), i % 12, 1 + (i % 28))).toISOString().slice(0, 10),
      indie: play.includes('i') ? true : play.includes('n') ? false : undefined,
      vr: i % 7 === 1 ? undefined : i % 11 === 5 ? 'only' : i % 11 === 8 ? 'supported' : 'none',
      length: modes.includes('single') && n % 4 !== 0 ? { low: 60 * (1 + (i % 9) ** 2), middle: 90 * (1 + (i % 9) ** 2), high: 150 * (1 + (i % 9) ** 2) } : undefined,
      addedAt: new Date(Date.now() - Math.floor(next() ** 2 * 400) * DAY).toISOString(),
      description: n % 3 === 0 ? undefined : `Sample description for ${title}. The real text comes from the store and can run to a few sentences.`
    }
  })
}

const FOUND: SteamOption[] = ([['367520', 'Hollow Knight', 2017, 'Team Cherry'], ['1030300', 'Hollow Knight: Silksong', 2025, 'Team Cherry'], ['413150', 'Stardew Valley', 2016, 'ConcernedApe']] as const).map(([appId, title, year, company]) => ({ appId, title, year, company, coverUrl: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg` }))

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const OK: Result = { ok: true }

const all = (...rules: CollectionRule[]): Collection['automatic'] => ({ match: 'all', rules })
const SAMPLE: Collection[] = [
  { name: 'Co-op', hdr: true },
  { name: 'Backlog', automatic: all({ field: 'playtime', is: 'atMost', minutes: 120 }, { field: 'finished', is: false }) },
  { name: 'Try next', gamePass: true, automatic: all({ field: 'finished', is: false }, { field: 'installed', is: false }) },
  { name: 'Quick puzzles', automatic: { match: 'any', rules: [{ field: 'genre', anyOf: ['Puzzle', 'Platformer'] }, { field: 'title', contains: 'balatro' }] } }
]
/** Different rules, for timing many automatic collections at once. */
const manyCollections = (count: number): Collection[] =>
  Array.from({ length: count }, (_, i) => ({
    name: `Automatic ${i + 1}`,
    automatic: all(
      { field: 'genre', anyOf: [GENRES[i % GENRES.length]!, GENRES[(i + 5) % GENRES.length]!] },
      { field: 'playtime', is: i % 2 ? 'atLeast' : 'atMost', minutes: 60 * (i + 1) },
      { field: 'lastPlayed', is: i % 3 ? 'notWithin' : 'within', days: 30 * (i + 1) },
      { field: 'title', contains: 'a' }
    )
  }))

function mockHdr(value: string | null): HdrState {
  if (value === 'ended') return { mainDisplay: 'off', turnedOn: false, offSince: Date.now() }
  if (value === 'closing') return { mainDisplay: 'on', turnedOn: true, offAt: Date.now() + 3_000 }
  if (value === 'problem') return { mainDisplay: 'on', turnedOn: true, problem: 'HDR could not be turned off after the last game. You can turn it off in Windows display settings.' }
  return { mainDisplay: value === 'on' || value === 'unsupported' || value === 'unavailable' ? value : 'off', turnedOn: false }
}

/** What the overlay finds on a PC. Without ?sources=, all is well. */
function mockSources(value: string | null): SourceCheck {
  const programs: SourceCheck['programs'] = { afterburner: 'running', rivatuner: 'running', hwinfo: 'missing', coretemp: 'missing' }
  if (value === 'closed') return { programs: { ...programs, afterburner: 'closed', rivatuner: 'closed' }, recording: 'allowed' }
  if (value === 'setting') return { programs: { ...programs, afterburner: 'silent' }, recording: 'allowed' }
  if (value === 'fallback') return { programs: { ...programs, rivatuner: 'missing' }, recording: 'allowed' }
  if (value === 'hwinfo') return { programs: { ...programs, afterburner: 'missing', hwinfo: 'silent' }, recording: 'allowed' }
  const missing: SourceCheck['programs'] = { ...programs, afterburner: 'missing', rivatuner: 'missing' }
  if (value === 'missing') return { programs: missing, recording: 'allowed' }
  if (value === 'denied') return { programs: missing, recording: 'denied' }
  if (value === 'sign-out') return { programs: { ...programs, rivatuner: 'closed' }, recording: 'signOut' }
  return { programs, recording: 'allowed' }
}

/** What a running overlay would hear on that PC. */
function mockLive({ programs, recording }: SourceCheck): LiveSources {
  const riva = programs.rivatuner === 'running'
  const records = recording === 'allowed'
  return {
    frames: riva ? { state: 'ok', from: 'rivatuner' } : { state: 'none' },
    latency: riva ? (records ? { state: 'ok', from: 'reflex' } : { state: 'limited', from: 'reflex' }) : { state: 'none' },
    gpu: riva ? { state: 'ok', from: 'nvidia' } : { state: 'limited', from: 'windows' },
    cpuHeat: programs.afterburner === 'running' ? { state: 'ok', from: 'afterburner' } : { state: 'none' }
  }
}

type Shown = Pick<OverlayState, 'games' | 'fixed' | 'warning'>
/** The games that an overlay which is on would find. */
function mockGames(value: string | null, [first, second]: { id: string; title: string }[]): Shown {
  if (!value || value === 'none' || !first || !second) return {}
  const name = { program: 'game.exe', title: first.title, gameId: first.id }
  const one = (state: OverlayGame['state'], api = 'DirectX 11'): OverlayGame => ({ ...name, playing: true, api, state })
  const other: OverlayGame = { program: 'other.exe', title: second.title, gameId: second.id, api: 'DirectX 12', state: 'showing' }
  const doubtful = one('doubtful', 'DirectX 10')
  if (value === 'two') return { games: [doubtful, other] }
  if (value === 'closed') return { warning: { ...name, state: 'doubtful' } }
  if (value === 'doubtful' || value === 'refused') return { games: [doubtful], warning: { ...name, state: 'doubtful' } }
  if (value === 'restart') return { games: [one('restart')], fixed: [{ ...name, state: 'restart' }] }
  if (value === 'fixed') return { games: [{ ...one('showing'), fixed: true }], fixed: [{ ...name, state: 'works' }] }
  if (value === 'still') return { games: [doubtful], fixed: [{ ...name, state: 'still' }] }
  if (value === 'lost') return { games: [one('lost')], fixed: [{ ...name, state: 'lost' }], warning: { ...name, state: 'lost' } }
  return { games: [one(value === 'starting' || value === 'waiting' || value === 'absent' ? value : 'showing')] }
}

/** What the app would show after the user's choice. */
function mockAnswer({ games = [], fixed = [], warning }: Shown, program: string, answer: GameAnswer): Shown {
  const game = games.find((one) => one.program === program) ?? warning
  const others = fixed.filter((one) => one.program !== program)
  const state = answer === 'fix' ? 'restart' : answer === 'undo' ? 'doubtful' : answer === 'seen' ? 'showing' : undefined
  if (!game || !state) return { games, fixed, ...(answer === 'folder' && { warning }) }
  return { games: games.map((one) => (one.program === program ? { ...one, state } : one)), fixed: answer === 'fix' ? [...others, { program, title: game.title, gameId: game.gameId, state: 'restart' }] : answer === 'undo' ? others : fixed }
}

const ACCOUNTS = ['gog', 'ubisoft', 'ea', 'battlenet'] as const

export function createMock(): LibraryApi {
  const query = new URLSearchParams(location.search)
  const state = query.get('state')
  const fresh = state === 'first-run' || state === 'empty'
  const status = (store: SyncedStore, over: Partial<StoreStatus>): StoreStatus => ({
    store, connection: 'disconnected', launcherInstalled: true, syncing: false, ...over
  })
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  const games = fresh ? [] : makeGames(Number(query.get('games')) || 600, query.has('invented'))
  const userData: Record<string, UserGameData> = {}
  if (!fresh) {
    for (const i of [1, 7, 9, 16]) userData[games[i]!.id] = { favourite: true }
    for (const i of [2, 6, 23, 24]) userData[games[i]!.id] = { ...userData[games[i]!.id], collections: ['Co-op'] }
    userData[games[33]!.id] = { hidden: true }
    for (const i of [4, 10]) userData[games[i]!.id] = { ...userData[games[i]!.id], excludedFrom: ['Backlog'] }
    for (const i of [0, 1]) userData[games[i]!.id] = { ...userData[games[i]!.id], hdr: true }
    for (const i of [2, 3, 7, 15, 34]) userData[games[i]!.id] = { ...userData[games[i]!.id], finished: true }
  }
  let mine: UserData = { games: userData, collections: fresh ? [] : [...SAMPLE, ...manyCollections(Number(query.get('collections')) || 0)] }
  let snapshot: LibrarySnapshot = {
    games,
    userData: mine.games,
    collections: mine.collections,
    statuses: fresh
      ? [
          status('steam', state === 'empty' ? { connection: 'connected', lastSyncAt: ago(1) } : {}),
          status('epic', { connection: 'not-required', launcherInstalled: false }),
          status('xbox', { connection: 'not-required' }),
          ...ACCOUNTS.map((store) => status(store, {}))
        ]
      : [
          status('steam', state === 'no-key' ? {} : { connection: 'connected', accountName: 'Sample player', lastSyncAt: ago(4) }),
          status('epic', { connection: 'not-required', launcherInstalled: false, lastSyncAt: ago(3000), lastError: state === 'notice' ? 'Could not read the launcher’s list.' : undefined }),
          status('xbox', { connection: 'not-required', lastSyncAt: ago(130) }),
          status('gog', { connection: 'connected', accountName: 'Sample player', lastSyncAt: ago(4) }),
          status('ubisoft', { lastSyncAt: ago(4) }),
          status('ea', { connection: 'expired', lastSyncAt: ago(4), lastError: state === 'notice' ? 'Your EA sign-in has ended. Sign in again in Settings to update these games.' : undefined }),
          status('battlenet', { launcherInstalled: false, lastSyncAt: ago(4) })
        ],
    settings: { market: 'DE', language: 'en-us', hdrOffAfter: true, gameLengths: true, animatedArt: query.has('clips') },
    version: query.get('version') ?? '0.0.0',
    startsWithWindows: false,
    dlssManager: true,
    gamepad: true,
    running: fresh || query.get('clips') === '' ? [] : games.filter((game) => game.installed).slice(1, 1 + Number(query.get('open') ?? 1)).map(({ id }) => id),
    hdr: mockHdr(query.get('hdr')),
    notices: state === 'notice' ? ['Your saved settings were damaged, so the defaults are in use.'] : undefined
  }

  let sources = mockSources(query.get('sources'))
  let shown = mockGames(query.get('overlay'), games.filter(({ installed, coverUrl }) => installed && coverUrl))
  const overlayNow = (on: boolean): OverlayState => {
    const riva = sources.programs.rivatuner === 'running'
    const { games: open, ...rest } = shown
    return { on, ...rest, ...(on && { sources: mockLive(sources), riva: riva ? 'open' : 'closed', ...(riva && { games: open }) }) }
  }
  if (query.has('overlay')) snapshot = { ...snapshot, overlay: overlayNow(true) }
  const listeners = new Set<(next: LibrarySnapshot) => void>()
  const update = (patch: Partial<LibrarySnapshot>) => {
    snapshot = { ...snapshot, ...patch }
    listeners.forEach((listener) => listener(snapshot))
  }
  const setStatus = (store: SyncedStore, patch: Partial<StoreStatus>) =>
    update({ statuses: snapshot.statuses.map((s) => (s.store === store ? { ...s, ...patch } : s)) })
  const noHdr: Result | undefined = query.get("hdr") === "unsupported" ? { ok: false, error: "Your main monitor does not support HDR, so it stays off." } : undefined
  // The real rules for changing data, so this cannot drift from the app.
  const change = async (result: Change): Promise<Result> => {
    if (!result.ok) return result
    mine = result.data
    update({ userData: mine.games, collections: mine.collections })
    return OK
  }

  const prices = mockDeals(query.get('deals'), () => snapshot.deals?.priceKey === 'connected')
  if (!fresh) snapshot = { ...snapshot, wishlist: mockWishlist(query.get('deals')), deals: { rates: SAMPLE_RATES, priceKey: query.has('pricekey') ? 'connected' : 'none', seenGames: 12 } }
  const emulators = mockEmulators(query.get('emulators'), () => snapshot, update)
  snapshot = emulators.first(snapshot)
  const mods = mockMods(query.get('mods'), () => snapshot, update)
  const nexus = mockNexus(query.get('nexus'), () => snapshot, update, mods.pickMod)
  snapshot = { ...snapshot, nexus: nexus.state }
  const automations = mockAutomations(query.get('automations'), () => snapshot, update, (id) => void change({ ok: true, data: dropAutomation(mine, id) }))
  const sampled = automations.first(snapshot)
  mine = { games: sampled.userData, collections: sampled.collections }
  snapshot = sampled
  const setWishes = (wishes: Wish[]) => update({ wishlist: { ...snapshot.wishlist, wishes, prices: snapshot.wishlist?.prices ?? {} } })
  return {
    ...prices,
    ...emulators.api,
    ...mods,
    ...nexus.api,
    ...mockSaves(query.get('saves'), () => snapshot, update),
    ...automations.api,
    async setPriceKey(key) {
      await wait(400)
      if (key.length < 16) return { ok: false, error: 'IsThereAnyDeal did not accept this key. Check it and try again.' }
      update({ deals: { ...snapshot.deals, priceKey: 'connected' } })
      return OK
    },
    async removePriceKey() {
      update({ deals: { ...snapshot.deals, priceKey: 'none' } })
      return OK
    },
    async clearSeenPrices() {
      update({ deals: { ...snapshot.deals, seenGames: 0 } })
      return OK
    },
    async openDealLink() {
      return OK
    },
    async changeWishlist(change) {
      if (isPassChange(change)) {
        update({ wishlist: { ...snapshot.wishlist!, passed: changePassed(snapshot.wishlist?.passed ?? [], change) } })
        return OK
      }
      const changed = changeWishes(snapshot.wishlist?.wishes ?? [], change, new Date())
      if (changed.ok) setWishes(changed.wishes)
      return changed.ok ? OK : changed
    },
    async refreshWishlist() {
      return OK
    },
    async checkStorage() {
      await wait(snapshot.storage ? 0 : 200)
      if (query.get('storage') === 'failed') return { ok: false, error: 'This is not available on this PC.' }
      if (!snapshot.storage) update({ storage: mockStorage(snapshot.games, query.get('storage')) })
      return OK
    },
    async measureStorage(on) {
      const { measuring, stopped, ...rest } = snapshot.storage!
      const left = measuring?.left ?? stopped ?? 0
      update({ storage: on ? { ...rest, measuring: { name: 'Hades', left } } : { ...rest, stopped: left } })
      return OK
    },
    async findLeftovers() {
      update({ storage: { ...snapshot.storage!, leftovers: { state: 'looking', libraries: 0, items: snapshot.storage!.leftovers?.items ?? [], problems: [] } } })
      await wait(400)
      update({ storage: { ...snapshot.storage!, leftovers: mockLeftovers(query.get('storage')) } })
      return OK
    },
    openLeftover: async () => OK,
    async removeLeftovers(ids) {
      await wait(500)
      if (query.get('storage') === 'binfull') return { ok: false, error: 'The Recycle Bin on D: holds up to 40.0 GB, and this is 41.8 GB. Choose less, or select Look inside and delete it yourself. Nothing was removed.' }
      const leftovers = snapshot.storage!.leftovers!
      update({ storage: { ...snapshot.storage!, leftovers: { ...leftovers, items: leftovers.items.filter(({ id }) => !ids.includes(id)) } } })
      return { ok: true, note: `${ids.length === 1 ? '1 item is' : `${ids.length} items are`} in the Recycle Bin. The space is free once you empty it.` }
    },
    openMover: async () => OK,
    async importSteamWishlist() {
      await wait(800)
      if (query.get('deals') === 'nowishes') setWishes(mockWishlist(null).wishes)
      return { ok: true, note: '5 games were added from your Steam wishlist.' }
    },
    async getSnapshot() {
      if (state === 'loading') await new Promise(() => {})
      await wait(300)
      if (state === 'error') throw new Error('The saved library could not be read.')
      return snapshot
    },
    async sync(store) {
      const stores = store ? [store] : snapshot.statuses.map((s) => s.store)
      stores.forEach((s) => setStatus(s, { syncing: true }))
      await wait(1500)
      for (const s of stores) {
        setStatus(s, { syncing: false, lastError: undefined, lastSyncAt: new Date().toISOString() })
      }
      return OK
    },
    async pickGame() {
      await wait(300)
      const pick = query.get('pick')
      const title = pick === 'unknown' ? 'My Own Little Game' : 'Hollow Knight'
      return {
        ok: true,
        picked: {
          token: '1', file: pick === 'unknown' ? 'mygame.exe' : 'hollow_knight.exe', folder: `D:\\Games\\${title}`, title,
          options: pick === 'unknown' || pick === 'offline' ? [] : FOUND.slice(0, pick === 'unsure' ? 3 : 2), sure: !pick,
          ...(pick === 'already' && { already: games[0]!.id }), ...(pick === 'offline' && { offline: true as const })
        }
      }
    },
    async findClip(id) {
      await wait(200)
      const game = snapshot.games.find((one) => one.id === id)
      const clip = CLIPS[game?.launch?.steamAppId ?? id.split(':')[1]!]
      return clip && `${TRAILER_HOST}/store_trailers/${clip}/microtrailer.webm`
    },
    async findOnSteam(title) {
      await wait(300)
      return title === 'fail' ? { ok: false, error: 'Steam did not answer. Try again.' } : { ok: true, options: FOUND.filter((one) => one.title.toLowerCase().includes(title.toLowerCase())) }
    },
    async addGame(_token, title, appId) {
      await wait(200)
      const id = 'other:sample'
      const found = FOUND.find((one) => one.appId === appId)
      update({ games: [...snapshot.games, { id, store: 'other', storeGameId: 'sample', title, access: 'local', kind: 'game', installed: query.get('pick') !== 'moved', installPath: `D:\\Games\\${title}`, coverUrl: found?.coverUrl, companies: found?.company ? [found.company] : undefined, launch: { exe: 'D:\\Games\\a.exe', ...(appId && { steamAppId: appId }) } }] })
      return { ok: true, id }
    },
    async editAddedGame(id, title, appId) {
      const found = FOUND.find((one) => one.appId === appId)
      update({ games: snapshot.games.map((game) => (game.id === id ? { ...game, title, coverUrl: found?.coverUrl, launch: { ...game.launch, steamAppId: appId } } : game)) })
      return OK
    },
    async locateAddedGame(id) {
      update({ games: snapshot.games.map((game) => (game.id === id ? { ...game, installed: true } : game)) })
      return OK
    },
    async removeAddedGame(id) {
      update({ games: snapshot.games.filter((game) => game.id !== id) })
      return OK
    },
    updateGames: async (ids, patch) => (patch.hdr && noHdr) || change(changeGames(mine, ids, patch)),
    createCollection: async (collection) => (collection.hdr && noHdr) || change(createCollection(mine, collection)),
    updateCollection: async (name, collection) => (collection.hdr && !mine.collections.find((other) => other.name === name)?.hdr && noHdr) || change(updateCollection(mine, name, collection)),
    checkHdr: async () => noHdr || OK,
    async turnHdrBackOn() {
      update({ hdr: { mainDisplay: 'on', turnedOn: false } })
      return OK
    },
    async answerHdr(keep) {
      update({ hdr: { mainDisplay: keep ? 'on' : 'off', turnedOn: false } })
      return OK
    },
    deleteCollection: (name) => change({ ok: true, data: deleteCollection(mine, name) }),
    async updateSettings(patch) {
      update({ settings: { ...snapshot.settings, ...patch } })
      return OK
    },
    async showOverlay(on) {
      update({ overlay: overlayNow(on) })
      return OK
    },
    async previewOverlay(look) {
      update({ overlay: { ...overlayNow(snapshot.overlay?.on ?? false), ...(look && { preview: true as const }) } })
      return OK
    },
    async changeOverlayPreview() {
      return OK
    },
    async listOpenApps() {
      await wait(300)
      return query.get('apps') === 'none' ? [] : [['discord.exe', 'Discord'], ['firefox.exe', 'Firefox'], ['spotify.exe', 'Spotify'], ['notepad.exe', 'Notepad']].map(([file, name]) => ({ file: file!, name: name! }))
    },
    async checkOverlaySources() {
      await wait(200)
      return query.get('sources') === 'failed' ? undefined : sources
    },
    async fixOverlaySource(fix) {
      await wait(800)
      if (fix === 'allowRecording') sources = { ...sources, recording: 'signOut' }
      if (fix === 'startAfterburner') sources = { ...sources, programs: { ...sources.programs, afterburner: 'running' } }
      if (fix === 'startRivatuner') sources = { ...sources, programs: { ...sources.programs, rivatuner: 'running' } }
      if (snapshot.overlay?.on) update({ overlay: overlayNow(true) })
      return OK
    },
    async answerOverlayGame(program, answer) {
      await wait(answer === 'fix' || answer === 'undo' ? 800 : 50)
      if (answer === 'fix' && query.get('overlay') === 'refused') return { ok: false, error: 'Nothing was changed. Most often that is because Windows did not get permission. Try again and choose Yes, or do it yourself.' }
      shown = mockAnswer(shown, program, answer)
      update({ overlay: overlayNow(snapshot.overlay?.on ?? false) })
      return OK
    },
    async closeGame(_id, force) {
      await wait(1500)
      if (!force && query.get('close') === 'stuck') return { ok: false, error: 'The game is still open. It may be saving, or asking you something.' }
      update({ running: [] })
      return OK
    },
    async runAction(id, action) {
      await wait(400)
      if (id.startsWith('epic:')) return { ok: false, error: 'The Epic Games Launcher is not installed on this PC.' }
      return action === 'play' && query.get('hdr') === 'unavailable' ? { ok: true, note: 'HDR could not be turned on.' } : OK
    },
    async clearPlaytime() {
      update({ countedGames: 0 })
      return OK
    },
    async setStartWithWindows(startsWithWindows) {
      update({ startsWithWindows })
      return OK
    },
    async checkForUpdate() {
      return { ok: true, note: 'You have the newest version.' }
    },
    async installUpdate() {
      return OK
    },
    async openDlssManager() {
      return OK
    },
    async openSteamKeyPage() {
      return OK
    },
    async setSteamApiKey(key) {
      await wait(300)
      if (!/^[0-9a-f]{32}$/i.test(key)) return { ok: false, error: 'That does not look like a Steam key. It has 32 letters and numbers.' }
      setStatus('steam', { connection: 'connected', accountName: 'Sample player', lastError: undefined })
      return OK
    },
    async disconnectSteam() {
      setStatus('steam', { connection: 'disconnected', accountName: undefined, lastError: undefined })
      return OK
    },
    async connectStore(store) {
      await wait(1500)
      setStatus(store, { connection: 'connected', accountName: 'Sample player', lastError: undefined })
      return OK
    },
    async disconnectStore(store) {
      setStatus(store, { connection: 'disconnected', accountName: undefined, lastError: undefined })
      return OK
    },
    onSnapshot(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}
