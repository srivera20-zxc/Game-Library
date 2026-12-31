import type { FocusApp } from '../shared/focus'
import type { GameAnswer, LayoutConfig } from '../shared/overlay'
import { automationFor, type AutomationDraft, type AutomationsChange, type PickedFileResult, type PickedFolderResult, type RunAnswer, type Side } from '../shared/automations'
import { sameName, startOfDay, wantsHdr } from '../shared/collections'
import { isExtra, isSetAside } from '../shared/extras'
import type { SourceCheck, SourceFix } from '../shared/sources'
import type {
  AccountStore,
  AddResult,
  Collection,
  Game,
  GameAction,
  LibraryApi,
  LibrarySnapshot,
  PickResult,
  Provider,
  Result,
  SearchResult,
  Settings,
  SyncedStore,
  StoreStatus,
  UserDataChange
} from '../shared/types'
import type { Automations } from './automations/automations'
import type { AddedGames } from './added/added-games'
import { openInStoreApp, runAction, type ActionSystem } from './actions'
import { FIRST_MARKETS, MARKETS, PRICE_REGIONS } from '../shared/markets'
import type { AuthStatus, SteamKeyController, StoreAccountController } from './auth-contract'
import { dealMarket } from '../shared/deals'
import type { Candidate, Comparison, DealLink, DealPage, DealQuery, Found, FoundGames, FreeGame, GameNumbers, WishChange } from '../shared/deals'
import type { Deals } from './deals/deals'
import type { DlssManager } from './dlss-manager'
import { describeError } from './errors'
import type { HdrController } from './hdr/controller'
import { win32 } from 'node:path'
import { ACCOUNT_STORES, eachStore, isAccountStore, STORES } from './ids'
import { SyncCoordinator, toResult } from './library'
import type { SteamLength } from './providers/steam-length'
import type { PlaytimeCounter } from './playtime/counter'
import type { Pads } from './pads'
import type { RunningGames } from './running'
import type { Overlay } from './overlay/overlay'
import type { OverlayGames } from './overlay/games'
import type { OverlaySetup } from './overlay/setup'
import type { SteamLookup } from './providers/steam-lookup'
import { openMover } from './storage/move'
import type { Storage } from './storage/storage'
import type { IfChanged, ImportedSet, ModAnswer, ModChange, ModConflict, ModHealth, ModLink, OwnModDetails, ModPickResult, ModPlanResult } from '../shared/mods'
import type { Mods } from './mods/mods'
import type { Picks } from '../shared/fomod'
import type { CollectionDetails, CollectionQuery, NexusChange, NexusCollections, NexusDetails, NexusGame, NexusLink, NexusMatch, NexusOrigin, NexusPage, NexusQuery } from '../shared/nexus'
import type { PluginList, PluginsChange } from '../shared/plugins'
import type { Nexus } from './nexus/nexus'
import type { Extras, InsideResult, PlaceChoice, RestorePlanResult, SavesChange, SavesLink } from '../shared/saves'
import type { Saves } from './saves/saves'
import type { EmulatorChange, EmulatorLink, PickedChoice, PickedResult, SavesResult } from '../shared/emulators'
import type { Emulators, Launch } from './emulators/emulators'
import type { AppStore, StoreData } from './store'
import { changeGames, createCollection, deleteCollection, dropAutomation, moveGame, updateCollection, type Change, type UserData } from './user-data'
import type { Updater } from './updater'
import { LauncherWatcher } from './watcher'

export interface AppLibraryOptions {
  store: AppStore
  providers: Provider[]
  /** Finds the clip of a game that Steam has too. */
  clip?(game: Game): Promise<string | undefined>
  /** Games that the user added from a program. */
  added?: AddedGames
  steamKey: SteamKeyController
  /** The user's sign-ins at other stores. */
  accounts?: Partial<Record<AccountStore, StoreAccountController>>
  /** Adds what Steam's public store knows about games that their own store says little about. */
  lookup?: Pick<SteamLookup, 'fill' | 'lookUp' | 'close'>
  /** Adds how long games take. Needs the details from `lookup`. */
  lengths?: Pick<SteamLength, 'fill' | 'lookUp' | 'close'>
  /** Turns HDR on before a game opens, and off after it closes. */
  hdr?: Pick<HdrController, 'beforeLaunch' | 'canTurnOn' | 'answer' | 'turnBackOn' | 'switchByHand' | 'getState' | 'close'>
  /** Counts the hours of games whose store gives none. */
  playtime?: Pick<PlaytimeCounter, 'beforeLaunch' | 'move' | 'fill' | 'count' | 'clear' | 'close'>
  /** Knows which games are open, whoever started them. */
  running?: Pick<RunningGames, 'ids' | 'check'>
  closeGame?(game: Game, force: boolean): Promise<Result>
  pads?: Pick<Pads, 'connected'>
  overlay?: Pick<Overlay, 'state' | 'show' | 'preview' | 'changePreview' | 'close'>
  overlayGames?: Pick<OverlayGames, 'answer'>
  focus?: { readonly problem?: string }
  deals?: Pick<Deals, 'findCandidates' | 'state' | 'settingsChanged' | 'wishlist' | 'findDeals' | 'findFreeGames' | 'findGames' | 'compare' | 'openLink' | 'changeWishlist' | 'refresh' | 'importFromSteam' | 'close'>
  storage?: Pick<Storage, 'state' | 'check' | 'measure' | 'findLeftovers' | 'openLeftover' | 'removeLeftovers' | 'close'>
  mods?: Pick<Mods, 'state' | 'check' | 'pick' | 'plan' | 'add' | 'drop' | 'change' | 'openLink' | 'answer' | 'picture' | 'details' | 'conflicts' | 'health' | 'plugins' | 'changePlugins' | 'exportSet' | 'importSet' | 'close'>
  nexus?: Pick<Nexus, 'state' | 'findCollections' | 'collection' | 'setKey' | 'removeKey' | 'change' | 'match' | 'findGames' | 'findMods' | 'details' | 'download' | 'again' | 'pick' | 'added' | 'checkUpdates' | 'origins' | 'openLink' | 'close'>
  saves?: Pick<Saves, 'state' | 'check' | 'backUpNow' | 'stop' | 'change' | 'pickPlace' | 'pickFolder' | 'addFile' | 'remove' | 'inside' | 'planRestore' | 'pickRestorePlace' | 'restore' | 'openLink' | 'beforePlay' | 'close'>
  /** Games that emulators play. */
  emulators?: Pick<Emulators, 'games' | 'state' | 'check' | 'refresh' | 'pick' | 'add' | 'change' | 'openLink' | 'findSaves' | 'play' | 'settingsChanged' | 'close'>
  /** Programs and scripts before and after a game. */
  automations?: Pick<Automations, 'state' | 'list' | 'before' | 'opened' | 'cancel' | 'check' | 'pickFile' | 'pickFolder' | 'saveDraft' | 'change' | 'test' | 'answer' | 'close'>
  listOpenApps?(): Promise<FocusApp[]>
  /** Finds what the overlay can read on this PC, and repairs it. */
  overlaySetup?: Pick<OverlaySetup, 'check' | 'fix'>
  /** Whether Windows starts the app at sign-in. Read each time, because Task Manager can change it too. */
  startup?: { isOn(): boolean; set(on: boolean): void }
  /** Missing for a copy that is not installed. */
  updater?: Pick<Updater, 'state' | 'check' | 'update' | 'close'>
  dlssManager?: Pick<DlssManager, 'installed' | 'show'>
  system: Omit<ActionSystem, 'isLauncherInstalled' | 'beforePlay'>
  /** The two-letter country set in Windows, which picks the Game Pass region on the first run. */
  region(): Promise<string | undefined>
  /** Shown in the interface. */
  version?: string
  now?(): Date
  watcher?: (onSettled: (store: SyncedStore) => void) => LauncherWatcher
}

const NOT_HERE = { ok: false, error: 'Games cannot be added here.' } as const
const NO_ACCOUNT = { ok: false, error: 'You cannot sign in to this store here.' } as const
const OK: Result = { ok: true }
const NO_NEXUS = { ok: false, error: 'Nexus Mods is not available here.' } as const
const NO_DEALS = { ok: false, error: 'Prices are not available here.' } as const
const NO_STORAGE = { ok: false, error: 'This is not available on this PC.' } as const
const NO_HDR = 'Your main monitor does not support HDR, so it stays off.'
const NO_AUTOMATION = { ok: false, error: 'That automation no longer exists.' } as const
const STEAM_KEY_PAGE = 'https://steamcommunity.com/dev/apikey'

/** Everything behind `window.library`, without Electron. Expects input that input.ts has already checked. */
/** Where Game Pass has no catalogue, the region counts for prices only. */
const regionSettings = (region: string | undefined): Pick<Settings, 'market'> | Pick<Settings, 'deals'> | undefined =>
  region === undefined ? undefined : MARKETS.includes(region) ? { market: region } : PRICE_REGIONS.includes(region) ? { deals: { market: region } } : undefined

export class AppLibrary implements LibraryApi {
  private readonly listeners = new Set<(snapshot: LibrarySnapshot) => void>()
  private readonly watcher: LauncherWatcher
  private connections: Partial<Record<SyncedStore, AuthStatus>> = {}

  private constructor(
    private readonly options: AppLibraryOptions,
    private readonly coordinator: SyncCoordinator,
    private userData: UserData,
    private readonly settings: { current: Settings }
  ) {
    const onSettled = (store: SyncedStore): void => {
      // Epic's list of owned games is also a file on this PC.
      if (store === 'epic') this.syncInBackground(store)
      else this.rescan(store)
    }
    this.watcher = options.watcher?.(onSettled) ?? new LauncherWatcher(onSettled)
  }

  /** Loads saved data only, so the window can show it before any sync. */
  static async open(options: AppLibraryOptions): Promise<AppLibrary> {
    const { store } = options
    const firstRun = await store.isFirstRun()
    const [libraries, userData, loadedSettings] = await Promise.all([
      Promise.all(STORES.map((id) => store.library[id].load())),
      store.userData.load(),
      store.settings.load()
    ])
    const settings = { current: loadedSettings }
    if (firstRun || !loadedSettings.regionChecked) {
      const region = await options.region()
      // A user who is there already keeps a region that they could have chosen. An unknown one became the US without a word.
      const isOpen = firstRun || (loadedSettings.market === 'US' && !loadedSettings.deals?.market && region !== undefined && !FIRST_MARKETS.includes(region))
      settings.current = { ...loadedSettings, ...(isOpen && regionSettings(region)), regionChecked: true }
      // Saved even when unchanged, so a later start does not choose again.
      await store.settings.save(settings.current).catch(() => undefined)
    }
    const initial: Record<SyncedStore, StoreData> = eachStore((id) => libraries[STORES.indexOf(id)]!)
    const app: AppLibrary = new AppLibrary(
      options,
      new SyncCoordinator({
        providers: options.providers,
        initial,
        save: (id, data) => store.library[id].save(data),
        settings: () => settings.current,
        onChange: () => app.changed(),
        now: options.now
      }),
      userData,
      settings
    )
    await app.refreshConnections()
    return app
  }

  get currentSettings(): Settings {
    return this.settings.current
  }

  get games(): Game[] {
    const added = this.options.added?.games ?? []
    // The user added these before the app knew their store, and their hours and favourites are there.
    const programs = added.flatMap(({ launch }) => launch?.exe?.toLowerCase() ?? [])
    const isAdded = ({ store, installPath }: Game): boolean => {
      if (!isAccountStore(store) || !installPath || programs.length === 0) return false
      const folder = `${win32.normalize(installPath).toLowerCase().replace(/\\+$/, '')}\\`
      return programs.some((exe) => exe.startsWith(folder))
    }
    return [...this.coordinator.games().filter((game) => !isAdded(game)), ...added, ...(this.options.emulators?.games ?? [])]
  }

  /** Every folder that a store has a game in, whether the app shows that store or not. */
  get installedFolders(): string[] {
    return STORES.flatMap((store) => this.coordinator.data(store).installed.flatMap(({ installPath }) => installPath ?? []))
  }

  /** Whether a game is open now, whoever started it. Tools such as Wallpaper Engine can stay open for days and do not count. */
  async isGameOpen(): Promise<boolean> {
    const open = (await this.options.running?.check()) ?? []
    return open.length > 0 && this.games.some((game) => open.includes(game.id) && !isExtra(game, this.userData.games[game.id]))
  }

  /** Whether something is a tool, or hidden by the user. */
  isAside(game: Game): boolean {
    return isSetAside(game, this.userData.games[game.id])
  }

  /** Looks for installed games again, without a full sync. */
  rescan(store: SyncedStore): void {
    void this.coordinator.rescan(store)
  }

  /** Tells the interface about details that arrived in the background. */
  refresh(): void {
    this.publish()
  }

  async getSnapshot(): Promise<LibrarySnapshot> {
    return this.snapshot()
  }

  onSnapshot(listener: (snapshot: LibrarySnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  async sync(store?: SyncedStore): Promise<Result> {
    const stores = store ? [store] : STORES.filter((id) => this.isShown(id))
    const [results] = await Promise.all([Promise.all(stores.map((id) => this.afterSync(id, this.coordinator.sync(id)))), this.options.added?.refresh(), this.options.emulators?.refresh()])
    return combine(results)
  }

  async findClip(gameId: string): Promise<string | undefined> {
    const game = this.currentSettings.animatedArt !== false ? this.games.find(({ id }) => id === gameId) : undefined
    return game && this.options.clip?.(game)
  }

  async pickGame(): Promise<PickResult> {
    return (await this.options.added?.pick(this.games)) ?? NOT_HERE
  }

  async findOnSteam(title: string): Promise<SearchResult> {
    return (await this.options.added?.find(title)) ?? NOT_HERE
  }

  async addGame(token: string, title: string, appId?: string): Promise<AddResult> {
    const added = (await this.options.added?.add(token, title, appId)) ?? NOT_HERE
    if (added.ok) this.lookUpLengths()
    return added
  }

  async editAddedGame(gameId: string, title: string, appId?: string): Promise<Result> {
    const edited = (await this.options.added?.edit(gameId, title, appId)) ?? NOT_HERE
    if (edited.ok) this.lookUpLengths()
    return edited
  }

  async locateAddedGame(gameId: string): Promise<Result> {
    return (await this.options.added?.locate(gameId)) ?? NOT_HERE
  }

  async removeAddedGame(gameId: string): Promise<Result> {
    return (await this.options.added?.remove(gameId)) ?? NOT_HERE
  }

  /** The ids of the automations that run for this game. */
  automationsOf(gameId: string): string[] {
    const list = this.options.automations?.list ?? []
    const game = list.length > 0 ? this.games.find(({ id }) => id === gameId) : undefined
    if (!game) return []
    const [filled = game] = this.filled([game])
    return list.filter((one) => automationFor(one, filled, this.userData.collections, this.userData.games[gameId], this.today()).on).map(({ id }) => id)
  }

  async updateGames(gameIds: string[], change: UserDataChange): Promise<Result> {
    if (!Object.keys(change.automations ?? {}).every((id) => this.knowsAutomation(id))) return NO_AUTOMATION
    const checked = change.hdr ? await this.checkHdr() : OK
    return checked.ok ? this.changeUserData(changeGames(this.userData, gameIds, change)) : checked
  }

  async createCollection(collection: Collection): Promise<Result> {
    const checked = collection.hdr ? await this.checkHdr() : OK
    return checked.ok ? this.changeUserData(createCollection(this.userData, this.withKnown(collection))) : checked
  }

  async updateCollection(name: string, collection: Collection): Promise<Result> {
    // One that already has HDR can still be renamed or get other rules.
    const had = this.userData.collections.some((other) => other.hdr && sameName(other.name, name))
    const checked = collection.hdr && !had ? await this.checkHdr() : OK
    return checked.ok ? this.changeUserData(updateCollection(this.userData, name, this.withKnown(collection))) : checked
  }

  async checkHdr(): Promise<Result> {
    return (await this.options.hdr?.canTurnOn()) === false ? { ok: false, error: NO_HDR } : OK
  }

  async answerHdr(keep: boolean): Promise<Result> {
    return (await this.options.hdr?.answer(keep)) ?? OK
  }

  async turnHdrBackOn(): Promise<Result> {
    return (await this.options.hdr?.turnBackOn()) ?? OK
  }

  async switchHdr(on: boolean): Promise<Result> {
    return (await this.options.hdr?.switchByHand(on)) ?? OK
  }

  async deleteCollection(name: string): Promise<Result> {
    return this.changeUserData({ ok: true, data: deleteCollection(this.userData, name) })
  }

  async updateSettings(patch: Partial<Settings>): Promise<Result> {
    const before = this.settings.current
    const next = { ...before, ...patch }
    if (JSON.stringify(next) === JSON.stringify(before)) return { ok: true }
    this.settings.current = next
    if ((next.emulators !== false) !== (before.emulators !== false)) this.options.emulators?.settingsChanged()
    this.publish()
    if (dealMarket(next) !== dealMarket(before) || next.deals?.currency !== before.deals?.currency) this.options.deals?.settingsChanged()
    // Only the Game Pass catalogue depends on region and language.
    const wanted = next.gamePassCatalogue !== false
    if (wanted && (next.market !== before.market || next.language !== before.language || before.gamePassCatalogue === false)) this.syncInBackground('xbox')
    for (const store of before.hiddenStores ?? []) if (!next.hiddenStores?.includes(store)) this.syncInBackground(store)
    if (next.gameLengths && !before.gameLengths) this.lookUpLengths()
    return this.saved(this.options.store.settings.save(next))
  }

  async runAction(gameId: string, action: GameAction): Promise<Result> {
    const game = this.games.find(({ id }) => id === gameId)
    if (!game) return { ok: false, error: 'This game is no longer in your library.' }
    // A tool such as Wallpaper Engine shows its window when it is started again.
    if (action === 'play' && !isExtra(game, this.userData.games[gameId]) && this.options.running?.ids.includes(gameId) && (await this.options.running.check()).includes(gameId)) {
      return { ok: false, error: `${game.title} is already open.` }
    }
    if (action === 'play' && game.store === 'emulator') return this.playEmulated(gameId)
    const held = action === 'play' ? await this.options.saves?.beforePlay(gameId) : undefined
    if (held && !held.ok) return held
    const result = await runAction(game, action, {
      ...this.options.system,
      beforePlay: (played) => this.beforePlay(played),
      epicPage: async (namespace) => this.options.providers.find(({ store }) => store === 'epic')?.pageName?.(namespace),
      launcherPath: async (store) => this.options.providers.find((candidate) => candidate.store === store)?.launcherPath?.(),
      isLauncherInstalled: this.isLauncherInstalled
    })
    if (action === 'play' && result.ok) this.options.automations?.opened(gameId)
    return result
  }

  private readonly isLauncherInstalled: ActionSystem['isLauncherInstalled'] = async (store) =>
    this.options.providers.find((provider) => provider.store === store)?.isLauncherInstalled() ?? false

  async closeGame(gameId: string, force: boolean): Promise<Result> {
    const game = this.games.find(({ id }) => id === gameId)
    if (!game) return { ok: false, error: 'This game is no longer in your library.' }
    const result = (await this.options.closeGame?.(game, force)) ?? { ok: false, error: 'This is not available on this PC.' }
    if (result.ok) await this.options.running?.check()
    return result
  }

  async clearPlaytime(): Promise<Result> {
    const cleared = this.options.playtime?.clear() ?? Promise.resolve()
    this.publish()
    return this.saved(cleared)
  }

  async setStartWithWindows(on: boolean): Promise<Result> {
    const { startup } = this.options
    startup?.set(on)
    this.publish()
    return startup?.isOn() === on ? { ok: true } : { ok: false, error: 'Windows did not accept the change. Look under Startup apps in Task Manager.' }
  }

  async showOverlay(on: boolean): Promise<Result> {
    this.options.overlay?.show(on)
    return { ok: true }
  }

  async previewOverlay(look?: LayoutConfig): Promise<Result> {
    this.options.overlay?.preview(look)
    return { ok: true }
  }

  async changeOverlayPreview(look: LayoutConfig): Promise<Result> {
    this.options.overlay?.changePreview(look)
    return { ok: true }
  }

  async listOpenApps(): Promise<FocusApp[] | undefined> {
    return this.options.listOpenApps?.()
  }

  async checkOverlaySources(): Promise<SourceCheck | undefined> {
    return this.options.overlaySetup?.check()
  }

  async checkForUpdate(): Promise<Result> {
    return this.options.updater?.check() ?? { ok: false, error: 'This copy cannot update itself.' }
  }

  async installUpdate(): Promise<Result> {
    return this.options.updater?.update() ?? { ok: false, error: 'This copy cannot update itself.' }
  }

  async fixOverlaySource(fix: SourceFix): Promise<Result> {
    return this.options.overlaySetup?.fix(fix) ?? { ok: false, error: 'This is not available on this PC.' }
  }

  async answerOverlayGame(program: string, answer: GameAnswer): Promise<Result> {
    return this.options.overlayGames?.answer(program, answer) ?? { ok: false, error: 'This is not available on this PC.' }
  }

  async openDlssManager(): Promise<Result> {
    return this.options.dlssManager?.show() ?? { ok: false, error: 'DLSS 5 Manager was not found on this PC.' }
  }

  async findDeals(query: DealQuery): Promise<Found<DealPage>> {
    return this.options.deals?.findDeals(query) ?? NO_DEALS
  }

  async findCandidates(): Promise<Found<Candidate[]>> {
    return this.options.deals?.findCandidates() ?? NO_DEALS
  }

  async findFreeGames(): Promise<Found<FreeGame[]>> {
    return this.options.deals?.findFreeGames() ?? NO_DEALS
  }

  async findPrices(title: string): Promise<Found<FoundGames>> {
    return this.options.deals?.findGames(title) ?? NO_DEALS
  }

  async comparePrices(game: GameNumbers): Promise<Found<Comparison>> {
    return this.options.deals?.compare(game) ?? NO_DEALS
  }

  async openDealLink(link: DealLink): Promise<Result> {
    if ((link.to === 'deal' || link.to === 'steam') && link.appId) {
      const game: Game = { id: `steam:${link.appId}`, store: 'steam', storeGameId: link.appId, title: '', access: 'owned', installed: false }
      if (await openInStoreApp(game, { openUri: this.options.system.openUri, isLauncherInstalled: this.isLauncherInstalled })) return OK
    }
    return this.options.deals?.openLink(link) ?? NO_DEALS
  }

  async changeWishlist(change: WishChange): Promise<Result> {
    return this.options.deals?.changeWishlist(change) ?? NO_DEALS
  }

  async refreshWishlist(): Promise<Result> {
    // The page has the last prices, and gets the new ones in a snapshot.
    void this.options.deals?.refresh(1)
    return OK
  }

  async importSteamWishlist(): Promise<Result> {
    return this.options.deals?.importFromSteam() ?? NO_DEALS
  }

  async checkStorage(): Promise<Result> {
    return this.options.storage?.check() ?? NO_STORAGE
  }

  async measureStorage(on: boolean): Promise<Result> {
    return this.options.storage?.measure(on) ?? NO_STORAGE
  }

  async findLeftovers(): Promise<Result> {
    return this.options.storage?.findLeftovers() ?? NO_STORAGE
  }

  async openLeftover(id: string): Promise<Result> {
    return this.options.storage?.openLeftover(id) ?? NO_STORAGE
  }

  async removeLeftovers(ids: string[]): Promise<Result> {
    return this.options.storage?.removeLeftovers(ids) ?? NO_STORAGE
  }

  async checkMods(gameId?: string): Promise<Result> {
    return this.options.mods?.check(gameId) ?? NO_STORAGE
  }

  async pickMod(gameId: string): Promise<ModPickResult> {
    return this.options.mods?.pick(gameId) ?? NO_STORAGE
  }

  async planMod(token: string, place: string, strip: boolean): Promise<ModPlanResult> {
    return this.options.mods?.plan(token, place, strip) ?? NO_STORAGE
  }

  async addMod(token: string, place: string, strip: boolean, name: string, on: boolean): Promise<ModAnswer> {
    const answer = (await this.options.mods?.add(token, place, strip, name, on)) ?? NO_STORAGE
    if (answer.ok) await this.options.nexus?.added()
    return answer
  }

  async answerMod(token: string, picks: Picks): Promise<ModPickResult> {
    return this.options.mods?.answer(token, picks) ?? NO_STORAGE
  }

  async findModPicture(token: string, path: string): Promise<string | undefined> {
    return this.options.mods?.picture(token, path)
  }

  async setNexusKey(key: string): Promise<Result> {
    return this.options.nexus?.setKey(key) ?? NO_NEXUS
  }

  async removeNexusKey(): Promise<Result> {
    return this.options.nexus?.removeKey() ?? NO_NEXUS
  }

  async changeNexus(change: NexusChange): Promise<ModAnswer> {
    return this.options.nexus?.change(change) ?? NO_NEXUS
  }

  async matchNexusGame(gameId: string): Promise<Found<NexusMatch>> {
    return this.options.nexus?.match(gameId) ?? NO_NEXUS
  }

  async findNexusGames(title: string): Promise<Found<NexusGame[]>> {
    return this.options.nexus?.findGames(title) ?? NO_NEXUS
  }

  async findNexusMods(gameId: string, query: NexusQuery): Promise<Found<NexusPage>> {
    return this.options.nexus?.findMods(gameId, query) ?? NO_NEXUS
  }

  async readNexusMod(gameId: string, modId: number): Promise<Found<NexusDetails>> {
    return this.options.nexus?.details(gameId, modId) ?? NO_NEXUS
  }

  async downloadNexus(gameId: string, modId: number, fileId: number, updates?: string): Promise<Result> {
    return this.options.nexus?.download(gameId, modId, fileId, updates) ?? NO_NEXUS
  }

  async retryNexus(id: string): Promise<Result> {
    return this.options.nexus?.again(id) ?? NO_NEXUS
  }

  async pickNexus(id: string, choose: boolean): Promise<ModPickResult> {
    return this.options.nexus?.pick(id, choose) ?? NO_NEXUS
  }

  async checkNexusUpdates(gameId: string, now: boolean): Promise<ModAnswer> {
    return this.options.nexus?.checkUpdates(gameId, now) ?? NO_NEXUS
  }

  async findNexusOrigins(gameId: string, id: string): Promise<Found<NexusOrigin[]>> {
    return this.options.nexus?.origins(gameId, id) ?? NO_NEXUS
  }

  async openNexusLink(link: NexusLink): Promise<Result> {
    return this.options.nexus?.openLink(link) ?? NO_NEXUS
  }

  async dropMod(): Promise<Result> {
    return this.options.mods?.drop() ?? NO_STORAGE
  }

  async changeMods(gameId: string, change: ModChange, ifChanged?: IfChanged): Promise<ModAnswer> {
    return this.options.mods?.change(gameId, change, ifChanged) ?? NO_STORAGE
  }

  async readOwnMod(gameId: string, id: string): Promise<Found<OwnModDetails>> {
    return this.options.mods?.details(gameId, id) ?? NO_STORAGE
  }

  async readModConflicts(gameId: string): Promise<Found<ModConflict[]>> {
    return this.options.mods?.conflicts(gameId) ?? NO_STORAGE
  }

  async checkModHealth(gameId: string): Promise<Found<ModHealth>> {
    return this.options.mods?.health(gameId) ?? NO_STORAGE
  }

  async readPlugins(gameId: string): Promise<Found<PluginList>> {
    return this.options.mods?.plugins(gameId) ?? NO_STORAGE
  }

  async changePlugins(gameId: string, change: PluginsChange): Promise<ModAnswer> {
    return this.options.mods?.changePlugins(gameId, change) ?? NO_STORAGE
  }

  async exportModSet(gameId: string, set?: string): Promise<ModAnswer> {
    return this.options.mods?.exportSet(gameId, set) ?? NO_STORAGE
  }

  async importModSet(gameId: string): Promise<Found<ImportedSet | null>> {
    return this.options.mods?.importSet(gameId) ?? NO_STORAGE
  }

  async findNexusCollections(gameId: string, query: CollectionQuery): Promise<Found<NexusCollections>> {
    return this.options.nexus?.findCollections(gameId, query) ?? NO_NEXUS
  }

  async readNexusCollection(gameId: string, slug: string): Promise<Found<CollectionDetails>> {
    return this.options.nexus?.collection(gameId, slug) ?? NO_NEXUS
  }

  async openModLink(gameId: string, link: ModLink): Promise<Result> {
    return this.options.mods?.openLink(gameId, link) ?? NO_STORAGE
  }

  async checkSaves(gameId?: string): Promise<Result> {
    return this.options.saves?.check(gameId) ?? NO_STORAGE
  }

  async backUpSaves(gameIds?: string[], note?: string): Promise<Result> {
    return this.options.saves?.backUpNow(gameIds, note) ?? NO_STORAGE
  }

  async stopSaves(): Promise<Result> {
    return this.options.saves?.stop() ?? NO_STORAGE
  }

  async changeSaves(change: SavesChange): Promise<Result> {
    return this.options.saves?.change(change) ?? NO_STORAGE
  }

  async pickSavePlace(gameId: string, choice: PlaceChoice): Promise<Result> {
    return this.options.saves?.pickPlace(gameId, choice) ?? NO_STORAGE
  }

  async pickSavesFolder(typed?: string): Promise<Result> {
    return this.options.saves?.pickFolder(typed) ?? NO_STORAGE
  }

  async addBackupFile(): Promise<Result> {
    return this.options.saves?.addFile() ?? NO_STORAGE
  }

  async removeBackups(ids: string[]): Promise<Result> {
    return this.options.saves?.remove(ids) ?? NO_STORAGE
  }

  async readBackup(id: string): Promise<InsideResult> {
    return this.options.saves?.inside(id) ?? NO_STORAGE
  }

  async planRestore(id: string): Promise<RestorePlanResult> {
    return this.options.saves?.planRestore(id) ?? NO_STORAGE
  }

  async pickRestorePlace(token: string, place: number, typed?: string): Promise<RestorePlanResult> {
    return this.options.saves?.pickRestorePlace(token, place, typed) ?? NO_STORAGE
  }

  async restoreSaves(token: string, extras: Extras): Promise<Result> {
    return this.options.saves?.restore(token, extras) ?? NO_STORAGE
  }

  async openSavesLink(link: SavesLink): Promise<Result> {
    return this.options.saves?.openLink(link) ?? NO_STORAGE
  }

  async checkAutomations(): Promise<Result> {
    return this.options.automations?.check() ?? NO_STORAGE
  }

  async pickAutomationFile(): Promise<PickedFileResult> {
    return this.options.automations?.pickFile() ?? NO_STORAGE
  }

  async pickAutomationFolder(): Promise<PickedFolderResult> {
    return this.options.automations?.pickFolder() ?? NO_STORAGE
  }

  async saveAutomation(draft: AutomationDraft): Promise<Result> {
    return this.options.automations?.saveDraft(draft) ?? NO_STORAGE
  }

  async changeAutomations(change: AutomationsChange): Promise<Result> {
    const result = (await this.options.automations?.change(change)) ?? NO_STORAGE
    // Nothing keeps a switch for one that is gone.
    return result.ok && change.do === 'remove' ? this.changeUserData({ ok: true, data: dropAutomation(this.userData, change.id) }) : result
  }

  async testAutomation(id: string, side: Side): Promise<Result> {
    return this.options.automations?.test(id, side) ?? NO_STORAGE
  }

  async answerAutomation(answer: RunAnswer): Promise<Result> {
    return this.options.automations?.answer(answer) ?? NO_STORAGE
  }

  async checkEmulators(again: boolean): Promise<Result> {
    return this.options.emulators?.check(again) ?? NO_STORAGE
  }

  async pickForEmulators(what: 'emulator' | 'folder' | 'file', token?: string): Promise<PickedResult> {
    return this.options.emulators?.pick(what, token) ?? NO_STORAGE
  }

  async addForEmulators(token: string, choice: PickedChoice): Promise<Result> {
    return this.options.emulators?.add(token, choice) ?? NO_STORAGE
  }

  async changeEmulators(change: EmulatorChange): Promise<Result> {
    return this.options.emulators?.change(change) ?? NO_STORAGE
  }

  async openEmulatorLink(link: EmulatorLink): Promise<Result> {
    return this.options.emulators?.openLink(link) ?? NO_STORAGE
  }

  async findSaves(gameId: string): Promise<SavesResult> {
    return this.options.emulators?.findSaves(gameId) ?? NO_STORAGE
  }

  async playDisc(gameId: string, disc: number): Promise<Result> {
    if ((await this.options.running?.check())?.includes(gameId)) return { ok: false, error: 'This game is already open. Change the disc in the emulator, or close the game first.' }
    return this.playEmulated(gameId, disc)
  }

  async openMover(store: SyncedStore): Promise<Result> {
    return openMover(store, this.options.providers.find((provider) => provider.store === store), this.options.system)
  }

  async openSteamKeyPage(): Promise<Result> {
    return this.attempt(async () => {
      await this.options.system.openUri(STEAM_KEY_PAGE)
      return { ok: true }
    })
  }

  async setSteamApiKey(key: string): Promise<Result> {
    const result = await this.attempt(() => this.options.steamKey.setKey(key))
    await this.refreshConnections()
    if (result.ok) this.syncInBackground('steam')
    return result
  }

  async disconnectSteam(): Promise<Result> {
    const result = await this.attempt(() => this.options.steamKey.disconnect())
    const forgotten = result.ok ? await this.coordinator.forgetLibrary('steam') : result
    await this.refreshConnections()
    return forgotten
  }

  async connectStore(store: AccountStore): Promise<Result> {
    const account = this.options.accounts?.[store]
    if (!account) return NO_ACCOUNT
    const result = await account.connect()
    await this.refreshConnections()
    if (result.ok && !result.note) this.syncInBackground(store)
    return result
  }

  async disconnectStore(store: AccountStore): Promise<Result> {
    const account = this.options.accounts?.[store]
    if (!account) return NO_ACCOUNT
    const result = await account.disconnect()
    const forgotten = result.ok ? await this.coordinator.forgetLibrary(store) : result
    await this.refreshConnections()
    return forgotten
  }

  /** Stops watching and waits for saves to finish. */
  async close(): Promise<void> {
    this.watcher.close()
    this.options.updater?.close()
    this.options.lookup?.close()
    this.options.lengths?.close()
    this.options.deals?.close()
    this.options.storage?.close()
    this.options.emulators?.close()
    // First, because a game that is about to start must not start any more.
    await this.options.automations?.close()
    await Promise.all([this.options.nexus?.close(), this.options.mods?.close(), this.options.saves?.close(), this.options.hdr?.close(), this.options.playtime?.close(), this.options.overlay?.close()])
    await Promise.all([this.options.store.flush(), this.options.steamKey.close(), ...Object.values(this.options.accounts ?? {}).map((account) => account.close())])
  }

  /** `game` has what the store says, without the counted hours. */
  private async beforePlay(game: Game): Promise<Launch> {
    const { hdr, playtime, automations } = this.options
    // First, because these can stop the start or change the display, and take as long as they need.
    const before = await automations?.before(game, this.automationsOf(game.id))
    if (before?.stop) return { stop: before.stop, cancel: async () => undefined, started: () => undefined }
    const wanted = this.wantsHdr(game)
    // A tool can stay open for days, and HDR would wait for it to close.
    const launch = wanted || !isExtra(game, this.userData.games[game.id]) ? await hdr?.beforeLaunch(game, wanted) : undefined
    const counting = await playtime?.beforeLaunch(game, before?.watch)
    const note = [before?.note, launch?.note].filter(Boolean).join(' ')
    return {
      ...(note && { note }),
      cancel: async () => {
        await Promise.all([launch?.cancel(), counting?.cancel()])
        automations?.cancel(game.id)
      },
      started: (pid) => {
        launch?.started?.(pid)
        counting?.started?.(pid)
      }
    }
  }

  private async playEmulated(gameId: string, disc?: number): Promise<Result> {
    const held = await this.options.saves?.beforePlay(gameId)
    if (held && !held.ok) return held
    const result = (await this.options.emulators?.play(gameId, disc, (game) => this.beforePlay(game))) ?? NO_STORAGE
    if (result.ok) {
      this.options.automations?.opened(gameId)
      void this.options.running?.check()
    }
    return result
  }

  /** Adds what other sources know to what the stores say. */
  private filled(games: Game[]): Game[] {
    const { lookup, lengths, playtime } = this.options
    const known = lookup?.fill(games) ?? games
    const timed = lengths?.fill(known) ?? known
    return playtime?.fill(timed) ?? timed
  }

  private lookUpLengths(): void {
    void this.options.lengths?.lookUp(this.filled(this.games))
  }

  private wantsHdr(game: Game): boolean {
    const [filled = game] = this.filled([game])
    return wantsHdr(filled, this.userData.collections, this.userData.games[game.id], this.today())
  }

  private today(): number {
    return startOfDay((this.options.now?.() ?? new Date()).getTime())
  }

  private readonly knowsAutomation = (id: string): boolean => this.options.automations?.list.some((one) => one.id === id) === true

  /** Without automations that were deleted in the meantime. */
  private withKnown({ automations, ...collection }: Collection): Collection {
    const known = automations?.filter(this.knowsAutomation) ?? []
    return { ...collection, ...(known.length > 0 && { automations: known }) }
  }

  private snapshot(): LibrarySnapshot {
    const notices = this.options.store.notices()
    const hdr = this.options.hdr?.getState()
    const running = this.options.running?.ids ?? []
    return {
      games: this.filled(this.games),
      userData: this.userData.games,
      collections: this.userData.collections,
      statuses: STORES.map((store) => this.status(store)),
      settings: this.settings.current,
      ...(this.options.version && { version: this.options.version }),
      ...(this.options.updater && { updates: true, update: this.options.updater.state }),
      ...(hdr && { hdr }),
      ...(running.length > 0 && { running }),
      ...(this.options.pads?.connected && { gamepad: true }),
      ...(this.options.playtime && { countedGames: this.options.playtime.count }),
      ...(this.options.overlay && { overlay: this.options.overlay.state }),
      ...(this.options.focus?.problem && { focusProblem: this.options.focus.problem }),
      ...(this.options.dlssManager?.installed && { dlssManager: true }),
      ...(this.options.startup && { startsWithWindows: this.options.startup.isOn() }),
      ...(this.options.deals && { wishlist: this.options.deals.wishlist, deals: this.options.deals.state }),
      ...(this.options.storage?.state && { storage: this.options.storage.state }),
      ...(this.options.mods?.state && { mods: this.options.mods.state }),
      ...(this.options.nexus && { nexus: this.options.nexus.state }),
      ...(this.options.saves && { saves: this.options.saves.state }),
      ...(this.options.emulators?.state && { emulators: this.options.emulators.state }),
      ...(this.options.automations && { automations: this.options.automations.state }),
      ...(notices.length > 0 && { notices })
    }
  }

  private status(store: SyncedStore): StoreStatus {
    const { launcherInstalled, lastSyncAt, scanError, libraryError } = this.coordinator.data(store)
    const lastError = [scanError, libraryError].filter(Boolean).join(' ')
    return {
      store,
      ...(this.connections[store] ?? { connection: 'not-required' }),
      launcherInstalled,
      syncing: this.coordinator.isSyncing(store),
      ...(lastSyncAt && { lastSyncAt }),
      ...(lastError && { lastError })
    }
  }

  private changed(): void {
    // A game that turns out to belong to another store keeps what the user chose, and its hours.
    let data = this.userData
    for (const { from, to } of this.coordinator.doubles()) {
      for (const id of from) {
        data = moveGame(data, id, to)
        this.options.playtime?.move(id, to)
      }
    }
    if (data !== this.userData) {
      this.userData = data
      void this.options.store.userData.save(data).catch(() => undefined)
    }
    this.publish()
  }

  private publish(): void {
    if (this.listeners.size === 0) return
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }

  private isShown(store: SyncedStore): boolean {
    return !this.currentSettings.hiddenStores?.includes(store)
  }

  private syncInBackground(store: SyncedStore): void {
    if (!this.isShown(store)) return
    void this.afterSync(store, this.coordinator.syncAfterChange(store))
  }

  /** A sync can reveal a rejected key or a launcher folder that did not exist before. */
  private async afterSync(store: SyncedStore, sync: Promise<Result>): Promise<Result> {
    const result = await sync
    const provider = this.options.providers.find((candidate) => candidate.store === store)
    const lookedUp = this.options.lookup?.lookUp(this.coordinator.games())
    this.lookUpLengths()
    // By then more Epic and Game Pass games are known on Steam.
    void lookedUp?.then(() => this.lookUpLengths())
    await Promise.all([this.refreshConnections(), provider && this.watcher.refresh(provider)])
    return result
  }

  private async refreshConnections(): Promise<void> {
    const status = (account: { getStatus(): Promise<AuthStatus> }): Promise<AuthStatus> => account.getStatus().catch((): AuthStatus => ({ connection: 'disconnected' }))
    const { steamKey, accounts = {} } = this.options
    const stores = ACCOUNT_STORES.flatMap((store) => (accounts[store] ? [{ store, account: accounts[store] }] : []))
    const [steam, ...others] = await Promise.all([status(steamKey), ...stores.map(({ account }) => status(account))])
    const next = { steam, ...Object.fromEntries(stores.map(({ store }, index) => [store, others[index]])) }
    if (JSON.stringify(next) === JSON.stringify(this.connections)) return
    this.connections = next
    this.publish()
  }

  private async changeUserData(change: Change): Promise<Result> {
    if (!change.ok) return change
    this.userData = change.data
    this.publish()
    return this.saved(this.options.store.userData.save(change.data))
  }

  private async saved(write: Promise<void>): Promise<Result> {
    try {
      await write
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `Could not save this change. ${describeError(error)}` }
    }
  }

  private async attempt(action: () => Promise<Result>): Promise<Result> {
    try {
      return await action()
    } catch (error) {
      return { ok: false, error: describeError(error) }
    }
  }
}

function combine(results: Result[]): Result {
  return toResult(results.map((result) => (result.ok ? undefined : result.error)))
}
