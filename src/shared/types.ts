/**
 * Shared contract between the main process, preload bridge and interface.
 * Owned by the orchestrator: workers propose changes instead of editing it.
 */

import type { AutomationsApi, AutomationsState } from './automations'
import type { Candidate, Comparison, DealLink, DealPage, DealSettings, DealsState, DealQuery, Found, FoundGames, FreeGame, GameNumbers, WishChange, Wishlist } from './deals'
import type { EmulatorChange, EmulatorLink, EmulatorsState, PickedChoice, PickedResult, SavesResult } from './emulators'
import type { FocusApp } from './focus'
import type { GameAnswer, LayoutConfig, OverlayConfig, OverlayLayout, OverlayState } from './overlay'
import type { SourceCheck, SourceFix } from './sources'
import type { Extras, InsideResult, PlaceChoice, RestorePlanResult, SavesChange, SavesLink, SavesState } from './saves'
import type { Picks } from './fomod'
import type { CollectionDetails, CollectionQuery, NexusChange, NexusCollections, NexusDetails, NexusGame, NexusLink, NexusMatch, NexusOrigin, NexusPage, NexusQuery, NexusState } from './nexus'
import type { PluginList, PluginsChange } from './plugins'
import type { IfChanged, ImportedSet, ModAnswer, ModChange, ModConflict, ModHealth, ModLink, OwnModDetails, ModPickResult, ModPlanResult, ModsState } from './mods'
import type { StorageState } from './storage'
import type { CoverEffect } from './covers'
import type { Accent, ThemeChoice } from './themes'

/** `other`: added by the user from a program on this PC. `emulator`: in a folder with games for an emulator. */
export type StoreId = SyncedStore | 'other' | 'emulator'
/** The stores that the app imports from. */
export type SyncedStore = 'steam' | 'epic' | 'xbox' | 'gog' | 'ubisoft' | 'ea' | 'battlenet'
/** Stores where the user can sign in, on the store's own page, to see games that are not installed. */
export type AccountStore = Extract<SyncedStore, 'gog' | 'ubisoft' | 'ea' | 'battlenet'>

/**
 * owned: in the user's account library.
 * gamepass: available through the PC Game Pass catalogue.
 * local: found installed, with ownership unknown.
 */
export type Access = 'owned' | 'gamepass' | 'local'

/**
 * Ways to play that the store lists. `multiplayer` is there whenever other people can join in any way,
 * so `coop` and `couch` (on one screen) never come without it.
 */
export type PlayMode = 'single' | 'multiplayer' | 'coop' | 'couch'

/** In minutes, for the middle half of the players: a quarter spent less than `low`, and a quarter more than `high`. */
export interface GameLength {
  low: number
  middle: number
  high: number
}

export interface Game {
  /** `${store}:${storeGameId}`, for example `steam:570`. Stable across syncs. A game for an emulator has `other:`, which older versions can read. */
  id: string
  store: StoreId
  /**
   * Steam appid, Epic appName, Microsoft Store product id (package family name if unknown), GOG product id, EA offer id,
   * Battle.net's code for the game, or a made-up one for an added game. For Ubisoft it comes from the title, because its
   * programs and its website use different ids.
   */
  storeGameId: string
  title: string
  /** The name of the console, for a game that an emulator plays. */
  system?: string
  access: Access
  installed: boolean
  /** What the store calls it. `extra`: a program, tool, test version or extra content. undefined when it does not say. */
  kind?: 'game' | 'extra'
  installPath?: string
  sizeBytes?: number
  /** undefined means the store did not tell us, which is different from 0. */
  playtimeMinutes?: number
  /** ISO 8601 */
  lastPlayedAt?: string
  /** The store's files on this PC say so. A date or playtime from anywhere else is stronger: see `isNeverPlayed`. */
  neverPlayed?: boolean
  /** ISO 8601. Set when this app counted the playtime itself, because the store gives none. */
  countedSince?: string
  /** Portrait cover, https only. */
  coverUrl?: string
  /** Wide art, https only. */
  heroUrl?: string
  description?: string
  /** Plain English names in the store's own wording, for example `Role-playing`. undefined when unknown. */
  genres?: string[]
  /** Never empty. undefined when the store lists none. */
  modes?: PlayMode[]
  /** undefined when unknown. */
  vr?: VrSupport
  /** false when a large company made or published it. undefined when there is none either way. */
  indie?: boolean
  /** About how long the game takes, from Steam's public reviews. undefined when unknown, and for games without single-player. */
  length?: GameLength
  /** The day it came out, as YYYY-MM-DD, from Steam. The other stores give the day they began to sell it, or nothing. */
  released?: string
  /** Developer and publisher. Only for Epic and Game Pass games, to tell apart games with the same title. */
  companies?: string[]
  /** ISO 8601. When this app first saw the game. */
  addedAt?: string
  /** Store-specific values needed to launch or install. Never credentials. */
  launch?: {
    packageFamilyName?: string
    applicationId?: string
    epicNamespace?: string
    epicCatalogItemId?: string
    /** The program of an added or GOG game. */
    exe?: string
    /** What the program of a GOG game is started with, and in which folder. */
    args?: string
    folder?: string
    /** Ubisoft Connect's number for an installed game. */
    ubisoftId?: string
    /** The same game on Steam, where an added game has its details from. */
    steamAppId?: string
    /** What an emulator plays: a file, or a folder that is the game. */
    file?: string
  }
}

/** What a scan of this PC found. Merged over library entries by id. */
export type InstalledGame = Pick<Game, 'id' | 'store' | 'storeGameId' | 'title'> &
  Partial<Pick<Game, 'installPath' | 'sizeBytes' | 'playtimeMinutes' | 'lastPlayedAt' | 'neverPlayed' | 'kind' | 'coverUrl' | 'heroUrl' | 'genres' | 'modes' | 'vr' | 'indie' | 'released' | 'companies' | 'launch'>>

/** What a store's online library or catalogue returned. */
export type LibraryGame = Omit<Game, 'installed' | 'installPath' | 'sizeBytes' | 'neverPlayed' | 'addedAt' | 'countedSince'>

/** User-made data. Stored apart from games so a sync can never overwrite it. */
export interface UserGameData {
  favourite?: boolean
  hidden?: boolean
  finished?: boolean
  /** The user's own word on whether this is a game. Missing when the app decides: see `isExtra`. */
  isGame?: boolean
  /** Whether Play turns on HDR on the main display first. Missing when the game follows its collections. */
  hdr?: boolean
  /** By the id of an automation: whether it runs for this game. Missing ones follow its collections. */
  automations?: Record<string, boolean>
  /** Focus mode leaves the other monitors alone during this game. */
  noFocus?: boolean
  /** Names of the collections this game was added to by hand. */
  collections?: string[]
  /** Names of the automatic collections whose rules skip this game. */
  excludedFrom?: string[]
}

/** One change applied to many games. Omitted fields stay as they are. */
export interface UserDataChange {
  favourite?: boolean
  hidden?: boolean
  finished?: boolean
  noFocus?: boolean
  /** null: let the app decide again. A favourite, finished or added game counts as a game again without this. */
  isGame?: boolean | null
  /** null: follow the collections again. */
  hdr?: boolean | null
  /** By the id of an automation. null: follow the collections again. */
  automations?: Record<string, boolean | null>
  addToCollections?: string[]
  removeFromCollections?: string[]
  /** Keeps the rules of these collections from adding the games. Being added by hand still counts. */
  excludeFrom?: string[]
  includeIn?: string[]
}

/**
 * A rule never matches a game whose value is unknown. For example, `playtime atMost 60`
 * leaves out games with no playtime data instead of treating them as unplayed.
 */
/** `orUnknown`: also takes games whose value is missing. Only for fields that can miss one. */
export type CollectionRule = RuleCondition & { orUnknown?: true }

type RuleCondition =
  | { field: 'installed' | 'finished' | 'favourite' | 'gamePass' | 'indie'; is: boolean }
  /** `singleOnly`: single-player and nothing else. The others say what a game includes. */
  | { field: 'players'; is: PlayMode | 'singleOnly' }
  /** `vr`: with or without the choice to play on a screen. `none`: no VR at all. */
  | { field: 'vr'; is: VrChoice }
  /** By the middle value of the length. */
  | { field: 'length'; is: LengthChoice }
  | { field: 'store'; anyOf: StoreId[] }
  /** Compared without regard to case. */
  | { field: 'genre'; anyOf: string[] }
  | { field: 'title'; contains: string }
  | { field: 'playtime'; is: 'atLeast' | 'atMost'; minutes: number }
  | { field: 'size'; is: 'atLeast' | 'atMost'; bytes: number }
  | { field: 'lastPlayed' | 'added'; is: 'within' | 'notWithin'; days: number }

/** `supported`: VR is optional. */
export type VrSupport = 'none' | 'supported' | 'only'
export type VrChoice = 'vr' | 'only' | 'none'

/** Up to 5 hours, 5 to 15, 15 to 40, and 40 or more. */
export type LengthChoice = 'short' | 'medium' | 'long' | 'huge'

export interface Collection {
  /** Unique without regard to case. */
  name: string
  /**
   * Makes the collection automatic: games that match are in it, and stay in only while they match.
   * Games added by hand are in it too. Omitted for a collection filled only by hand.
   */
  automatic?: { match: 'all' | 'any'; rules: CollectionRule[] }
  /** Play turns on HDR for the games in it, unless a game says otherwise. */
  hdr?: boolean
  /** The ids of the automations that run for the games in it, unless a game says otherwise. */
  automations?: string[]
  /** Holds games from the Game Pass catalogue only, on this PC or not. */
  gamePass?: boolean
}

export interface Settings {
  /** Two-letter market for the Game Pass catalogue, for example `US`. */
  market: string
  /** The region of Windows was looked at, also for the many regions that came with 0.11.1. */
  regionChecked?: boolean
  /** For example `en-us`. */
  language: string
  /** Turn HDR off again after the game closes. Only if this app turned it on. */
  hdrOffAfter: boolean
  /** Ask Steam for public reviews, to work out how long games take. Off means no such request. */
  gameLengths: boolean
  /** Count how long games run whose store does not say. Missing means yes. */
  countPlaytime?: boolean
  /** Show only the tray icon when Windows starts the app. Missing means yes. */
  startInTray?: boolean
  /** Closing the window leaves the app in the tray. Missing means yes. */
  closeToTray?: boolean
  /** Missing means no. */
  minimiseToTray?: boolean
  /** Show and update the Game Pass catalogue. Its games on this PC always show. Missing means yes. */
  gamePassCatalogue?: boolean
  /** The user says that they have a subscription. The app cannot see it. Missing means no. */
  hasGamePass?: boolean
  /** Chosen on the Deals tab. Always changed as a whole. */
  deals?: DealSettings
  /** Show the games that emulators play. Missing means yes. */
  emulators?: boolean
  /** Stores the user has turned off. Their data stays. Missing means none. */
  hiddenStores?: SyncedStore[]
  /** Play a short clip from the trailer above a game's details. Missing means yes. */
  animatedArt?: boolean
  /** Cover the other monitors with black while a game fills one. Missing means no. */
  focusMode?: boolean
  /** Turns focus mode on and off. Empty means none. Missing means FOCUS_SHORTCUT. */
  focusShortcut?: string
  /** Apps that stay visible on the black monitors. */
  focusApps?: FocusApp[]
  /** The black fades in and out. Missing means yes. */
  focusFade?: boolean
  /** Use the app with a game controller. Missing means yes. */
  controller?: boolean
  /** Look on GitHub for a new version of this app. Missing means yes. */
  checkUpdates?: boolean
  /** Missing until the user has chosen: Graphite, with its own accent. */
  theme?: ThemeChoice
  accent?: Accent
  /** Missing means glow. */
  coverEffect?: CoverEffect
  /** Missing until the user has changed something. */
  overlay?: OverlayConfig
  /** The overlay was on when last used, and comes back on with the app. Missing means no. */
  overlayOn?: boolean
  /** Missing means none. */
  overlayLayouts?: OverlayLayout[]
  /** The id of the layout that the overlay in use came from. It decides between layouts that look the same. */
  overlayLayout?: string
}

export interface HdrState {
  /** `waiting`: switched on, but Windows is not using it, for example on battery power. `unavailable`: Windows did not let the app ask. */
  mainDisplay: 'on' | 'off' | 'waiting' | 'unsupported' | 'unavailable'
  /** HDR is on because of this app. */
  turnedOn: boolean
  /** The last game has closed, and HDR turns off then, in milliseconds since 1970. See `answerHdr`. */
  offAt?: number
  /** It turned off then after a game, and `turnHdrBackOn` still works. */
  offSince?: number
  /** Set when turning HDR off failed. */
  problem?: string
}

/** A newer version of this app. */
export interface AppUpdate {
  version: string
  /** What is new, in plain text. */
  changes: string[]
  /** From 0 to 1, while it downloads. At 1, the app is about to close. */
  progress?: number
  /** Why the last try failed. */
  problem?: string
}

export type ConnectionState = 'connected' | 'disconnected' | 'expired' | 'not-required'

/** A game in Steam's public store that an added program could be. */
export interface SteamOption {
  appId: string
  title: string
  year?: number
  company?: string
  coverUrl?: string
}

/** A program the user chose, before it is added. */
export interface PickedGame {
  /** Stands for the program. The interface cannot name a path itself. */
  token: string
  file: string
  folder: string
  /** The best guess. */
  title: string
  options: SteamOption[]
  /** The first option fits exactly. */
  sure: boolean
  /** The id of a game from a store that this program belongs to. */
  already?: string
  /** Steam did not answer. */
  offline?: true
}

export type PickResult = { ok: true; note?: string; picked?: PickedGame } | { ok: false; error: string }
export type SearchResult = { ok: true; options: SteamOption[] } | { ok: false; error: string }
export type AddResult = { ok: true; note?: string; id: string } | { ok: false; error: string }

export interface StoreStatus {
  store: SyncedStore
  connection: ConnectionState
  /** Display name only. */
  accountName?: string
  launcherInstalled: boolean
  syncing: boolean
  lastSyncAt?: string
  /** Human-readable, with no tokens, URLs or account ids. */
  lastError?: string
}

export interface LibrarySnapshot {
  games: Game[]
  userData: Record<string, UserGameData>
  /** Every collection, including empty ones. */
  collections: Collection[]
  statuses: StoreStatus[]
  settings: Settings
  /** The version of this app, for example `0.1.4`. */
  version?: string
  /** Missing when this is the newest version, or that is not known. */
  update?: AppUpdate
  /** This copy can update itself. */
  updates?: boolean
  hdr?: HdrState
  /** The ids of the games that are open now. Only kept up to date while the window shows. */
  running?: string[]
  /** A game controller is connected. */
  gamepad?: boolean
  overlay?: OverlayState
  /** Why the shortcut of focus mode does not work. */
  focusProblem?: string
  /** DLSS 5 Manager is on this PC. */
  dlssManager?: boolean
  /** What Windows is set to do. Missing when this copy cannot start with Windows. */
  startsWithWindows?: boolean
  /** How many games this app has counted numbers for. */
  countedGames?: number
  /** Missing where prices are not looked up. */
  wishlist?: Wishlist
  deals?: DealsState
  /** How full the drives are. Missing until `checkStorage`. */
  storage?: StorageState
  /** The mods of installed games. Missing until `checkMods`. */
  mods?: ModsState
  nexus?: NexusState
  /** The saves of games and their backups. */
  saves?: SavesState
  /** Emulators and the folders with games for them. Missing until `checkEmulators`, unless there are some. */
  emulators?: EmulatorsState
  /** Programs and scripts that run before and after a game. */
  automations?: AutomationsState
  /** Problems with saved data that the user should know about, in plain language. */
  notices?: string[]
}

export type GameAction = 'play' | 'install' | 'uninstall' | 'openFolder' | 'openStorePage'

/** `note`: it worked, and there is something to tell the user. */
export type Result = { ok: true; note?: string } | { ok: false; error: string }

/** Exposed to the interface as `window.library`. */
export interface LibraryApi extends AutomationsApi {
  getSnapshot(): Promise<LibrarySnapshot>
  /** Rescans this PC and syncs online libraries. Omit `store` for all. */
  sync(store?: SyncedStore): Promise<Result>
  /** The address of a short silent clip of the game. undefined when there is none, or the user has turned this off. */
  findClip(gameId: string): Promise<string | undefined>
  /** Asks for a program on this PC and works out which game it is. Nothing is added yet. */
  pickGame(): Promise<PickResult>
  /** Looks up a title in Steam's public store. */
  findOnSteam(title: string): Promise<SearchResult>
  /** Adds the program from `pickGame`. `appId`: the game on Steam to take the cover and details from. */
  addGame(token: string, title: string, appId?: string): Promise<AddResult>
  editAddedGame(gameId: string, title: string, appId?: string): Promise<Result>
  /** Asks for the program again, for a game that was moved. */
  locateAddedGame(gameId: string): Promise<Result>
  /** Takes it out of the library. Its files stay. */
  removeAddedGame(gameId: string): Promise<Result>
  updateGames(gameIds: string[], change: UserDataChange): Promise<Result>
  createCollection(collection: Collection): Promise<Result>
  /** Replaces the collection called `name`. A new name also moves the games added by hand. */
  updateCollection(name: string, collection: Collection): Promise<Result>
  /** Deletes the collection only. Its games stay in the library. */
  deleteCollection(name: string): Promise<Result>
  /** Fails, with the reason, when the main monitor does not support HDR. */
  checkHdr(): Promise<Result>
  /** While HDR is about to turn off after a game: keeps it on, or turns it off at once. */
  answerHdr(keep: boolean): Promise<Result>
  /** For a minute after HDR has turned off after a game. */
  turnHdrBackOn(): Promise<Result>
  /** The user's own switch for the main monitor. The app then leaves HDR as they chose. */
  switchHdr(on: boolean): Promise<Result>
  updateSettings(patch: Partial<Settings>): Promise<Result>
  /** Deletes everything that this app counted itself. */
  clearPlaytime(): Promise<Result>
  setStartWithWindows(on: boolean): Promise<Result>
  runAction(gameId: string, action: GameAction): Promise<Result>
  /** Asks an open game to close, and waits up to 8 seconds for it. `force`: ends it without asking, so that what is not saved is lost. */
  closeGame(gameId: string, force: boolean): Promise<Result>
  /** Turns the performance overlay on or off, as its shortcut does. */
  showOverlay(on: boolean): Promise<Result>
  /** Shows this look on the screen with example numbers, without a game and without saving it. Without a look, it goes away. */
  previewOverlay(look?: LayoutConfig): Promise<Result>
  /** Only while the preview shows, so that a late change does not bring it back. */
  changeOverlayPreview(look: LayoutConfig): Promise<Result>
  /** The apps with an open window, to choose the ones that stay visible in focus mode. Undefined when that failed. */
  listOpenApps(): Promise<FocusApp[] | undefined>
  /** Looks at what this PC has for the overlay. Undefined when that failed. */
  checkOverlaySources(): Promise<SourceCheck | undefined>
  fixOverlaySource(fix: SourceFix): Promise<Result>
  /** What the user chose for one game of the overlay. `program`: its name there. `fix` and `undo` wait until the user has answered Windows. */
  answerOverlayGame(program: string, answer: GameAnswer): Promise<Result>
  checkForUpdate(): Promise<Result>
  /** Downloads the new version, closes the app and installs it. */
  installUpdate(): Promise<Result>
  /** Opens Steam's key page in the user's own browser. The address is fixed in the main process. */
  openDlssManager(): Promise<Result>
  openSteamKeyPage(): Promise<Result>
  /** The key goes to the main process and is never returned. */
  setSteamApiKey(key: string): Promise<Result>
  /** Deletes the saved key and the online Steam library. */
  disconnectSteam(): Promise<Result>
  /** Opens the store's own sign-in page and resolves when the user is done or has closed it. */
  connectStore(store: AccountStore): Promise<Result>
  /** Deletes the saved sign-in and the online library of that store. */
  disconnectStore(store: AccountStore): Promise<Result>
  findDeals(query: DealQuery): Promise<Found<DealPage>>
  /** Games on sale from public lists, the same for everybody. The interface picks from them. */
  findCandidates(): Promise<Found<Candidate[]>>
  /** Games for PC that cost nothing for now. */
  findFreeGames(): Promise<Found<FreeGame[]>>
  /** Games that shops sell, by their name. */
  findPrices(title: string): Promise<Found<FoundGames>>
  /** What every shop asks for one game. */
  comparePrices(game: GameNumbers): Promise<Found<Comparison>>
  /** Opens a shop or a source in the user's browser. The main process builds the address. */
  openDealLink(link: DealLink): Promise<Result>
  changeWishlist(change: WishChange): Promise<Result>
  /** Asks for prices that are more than an hour old. They arrive in the snapshot. */
  refreshWishlist(): Promise<Result>
  /** Adds the games on the public wishlist of the account that is signed in to Steam now. */
  importSteamWishlist(): Promise<Result>
  /** Looks at the drives and the folders of games, and measures those without a size. What it finds arrives in the snapshot. */
  checkStorage(): Promise<Result>
  /** Stops the measuring, or goes on with it. */
  measureStorage(on: boolean): Promise<Result>
  /** Looks for folders of Steam that no installed game uses. They arrive in the snapshot. */
  findLeftovers(): Promise<Result>
  /** Shows the folder in Explorer. */
  openLeftover(id: string): Promise<Result>
  /** Checks each one again and moves it to the Recycle Bin. Stops at the first that does not go. */
  removeLeftovers(ids: string[]): Promise<Result>
  /** Opens the place in the store's own app where games move to another drive. */
  openMover(store: SyncedStore): Promise<Result>
  /** Looks which installed games have mods, or at all mods of one game. What it finds arrives in the snapshot. */
  checkMods(gameId?: string): Promise<Result>
  /** Lets the user choose an archive and says what is in it. The game is not changed. */
  pickMod(gameId: string): Promise<ModPickResult>
  /** Says where the files of the chosen archive would go. With `OTHER_PLACE`, the user chooses a folder first. */
  planMod(token: string, place: string, strip: boolean): Promise<ModPlanResult>
  addMod(token: string, place: string, strip: boolean, name: string, on: boolean): Promise<ModAnswer>
  /** Forgets the chosen archive. */
  dropMod(): Promise<Result>
  /** Does nothing and gives the names if something else has changed files and `ifChanged` does not say what to do. */
  changeMods(gameId: string, change: ModChange, ifChanged?: IfChanged): Promise<ModAnswer>
  openModLink(gameId: string, link: ModLink): Promise<Result>
  /** Notes, history and files of a mod in the app. */
  readOwnMod(gameId: string, id: string): Promise<Found<OwnModDetails>>
  readModConflicts(gameId: string): Promise<Found<ModConflict[]>>
  /** Looks for what is wrong, and changes nothing. */
  checkModHealth(gameId: string): Promise<Found<ModHealth>>
  /** The plugins of a game from Bethesda, in the order that it loads them. */
  readPlugins(gameId: string): Promise<Found<PluginList>>
  changePlugins(gameId: string, change: PluginsChange): Promise<ModAnswer>
  /** Saves a set as a file where the user wants it. Without one, the mods as they are now. */
  exportModSet(gameId: string, set?: string): Promise<ModAnswer>
  /** Reads a file with a set and says what of it is here. Null if the user chose none. */
  importModSet(gameId: string): Promise<Found<ImportedSet | null>>
  findNexusCollections(gameId: string, query: CollectionQuery): Promise<Found<NexusCollections>>
  readNexusCollection(gameId: string, slug: string): Promise<Found<CollectionDetails>>
  /** Answers the questions of the installer in the chosen archive. */
  answerMod(token: string, picks: Picks): Promise<ModPickResult>
  /** A picture from that installer, as a data address. */
  findModPicture(token: string, path: string): Promise<string | undefined>
  /** Checks the key with Nexus Mods before it is saved. No method gives a saved key back. */
  setNexusKey(key: string): Promise<Result>
  removeNexusKey(): Promise<Result>
  changeNexus(change: NexusChange): Promise<ModAnswer>
  /** Which game on Nexus Mods this is. */
  matchNexusGame(gameId: string): Promise<Found<NexusMatch>>
  findNexusGames(title: string): Promise<Found<NexusGame[]>>
  findNexusMods(gameId: string, query: NexusQuery): Promise<Found<NexusPage>>
  readNexusMod(gameId: string, modId: number): Promise<Found<NexusDetails>>
  /** Loads a file, or opens its page where the user has to click there first. `updates`: the mod in the app that it is a newer version of. */
  downloadNexus(gameId: string, modId: number, fileId: number, updates?: string): Promise<Result>
  /** Tries a download again, or opens its page again. */
  retryNexus(id: string): Promise<Result>
  /** Says what is in a file that was loaded. `choose`: the user has the file already and says where it is. */
  pickNexus(id: string, choose: boolean): Promise<ModPickResult>
  /** Without `now`, only as often as the user wants. What it finds arrives in the snapshot. */
  checkNexusUpdates(gameId: string, now: boolean): Promise<ModAnswer>
  /** Where a mod in the app could come from. */
  findNexusOrigins(gameId: string, id: string): Promise<Found<NexusOrigin[]>>
  openNexusLink(link: NexusLink): Promise<Result>
  /** Looks where games keep their saves and which backups there are. With a game, only at that one. What it finds arrives in the snapshot. */
  checkSaves(gameId?: string): Promise<Result>
  /** Without games, all of them. */
  backUpSaves(gameIds?: string[], note?: string): Promise<Result>
  /** Ends the copying that the user started. */
  stopSaves(): Promise<Result>
  changeSaves(change: SavesChange): Promise<Result>
  /** These three ask the user with a window of Windows, unless the user typed a path. `typed`: the words as they are. */
  pickSavePlace(gameId: string, choice: PlaceChoice): Promise<Result>
  pickSavesFolder(typed?: string): Promise<Result>
  addBackupFile(): Promise<Result>
  /** To the Recycle Bin. */
  removeBackups(ids: string[]): Promise<Result>
  readBackup(id: string): Promise<InsideResult>
  /** Says what a restore would do, and changes nothing. */
  planRestore(id: string): Promise<RestorePlanResult>
  /** The user chooses the folder for a part of the backup, or typed it. `plan` is missing when they closed the window. */
  pickRestorePlace(token: string, place: number, typed?: string): Promise<RestorePlanResult>
  restoreSaves(token: string, extras: Extras): Promise<Result>
  openSavesLink(link: SavesLink): Promise<Result>
  /** Looks for emulators and in every folder with games for them. What it finds arrives in the snapshot. Without `again`, only when that was a while ago. */
  checkEmulators(again: boolean): Promise<Result>
  /** Lets the user choose an emulator, a folder or a file of a game, and says what it seems to be. `token`: a folder that the app suggested. */
  pickForEmulators(what: 'emulator' | 'folder' | 'file', token?: string): Promise<PickedResult>
  addForEmulators(token: string, choice: PickedChoice): Promise<Result>
  changeEmulators(change: EmulatorChange): Promise<Result>
  openEmulatorLink(link: EmulatorLink): Promise<Result>
  /** Files that look like saves of this game. The app only shows them. */
  findSaves(gameId: string): Promise<SavesResult>
  /** Starts a game with this disc instead of the first. */
  playDisc(gameId: string, disc: number): Promise<Result>
  /** Returns an unsubscribe function. */
  onSnapshot(listener: (snapshot: LibrarySnapshot) => void): () => void
}

/** Every importer implements this. Methods throw on failure; the caller keeps the last good data. */
export interface Provider {
  store: SyncedStore
  isLauncherInstalled(): Promise<boolean>
  scanInstalled(): Promise<InstalledGame[]>
  /** Where the store's launcher is on this PC. Only for stores that need its program itself. */
  launcherPath?(): Promise<string | undefined>
  /** Returns null when there is no source yet: no Steam key, no Epic launcher list, or no sign-in. */
  fetchLibrary(settings: Pick<Settings, 'market' | 'language'>): Promise<LibraryGame[] | null>
  /** The name of a game's page in the store, by the id that the store groups it under. */
  pageName?(namespace: string): Promise<string | undefined>
  /** Files or folders whose changes should trigger a rescan. */
  watchPaths(): Promise<string[]>
}
