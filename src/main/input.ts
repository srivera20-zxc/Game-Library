import { DEAL_SORTS, DISCOUNTS, FIXED_PAGES, parseDealSettings, isDealId, isGameNumber, isPageName, isWishId, TOP_PRICES, type DealLink, type DealQuery, type DealSort, type GameNumbers, type WishChange } from '../shared/deals'
import { parsePricedGame, parseTarget } from './deals/wishlist'
import { parseCollection, parseCollectionName } from '../shared/collections'
import { MAX_FOCUS_APPS, parseFocusApps } from '../shared/focus'
import { GAME_ANSWERS, isLayoutId, isProgram, isShortcut, parseLayoutConfig, parseLayouts, parseOverlay, type GameAnswer, type LayoutConfig } from '../shared/overlay'
import { isCoverEffect } from '../shared/covers'
import { CATEGORY_COLOURS, isModId, MOST_MOD_NOTE, OTHER_PLACE, type IfChanged, type ModChange, type ModLink } from '../shared/mods'
import { arePicks, type Picks } from '../shared/fomod'
import { COLLECTION_SORTS, isSlug, MOST_CHOSEN, MOST_QUEUED, NEXUS_EVERY, NEXUS_SORTS, type CollectionQuery, type CollectionSort, type NexusChange, type NexusEvery, type NexusGame, type NexusLink, type NexusQuery, type NexusSort } from '../shared/nexus'
import type { PluginsChange } from '../shared/plugins'
import { isDomain, isNumber } from './mods/record'
import { isNexusKey } from './nexus/key'
import { isAutomationId, MOST_AUTOMATIONS } from '../shared/automations'
import { isLeftoverId } from '../shared/storage'
import { isAccent, isThemeChoice } from '../shared/themes'
import type { AccountStore, Collection, GameAction, Settings, SyncedStore, UserDataChange } from '../shared/types'
import { isAccountStore, isGameId, isStoreId } from './ids'
import { isLanguage, isMarket } from './store'

/** Checks for everything that arrives from the interface. The message is shown to the user. */
export class InvalidInput extends Error {}

const ACTIONS: readonly GameAction[] = ['play', 'install', 'uninstall', 'openFolder', 'openStorePage']
const MAX_GAMES = 5000
const MAX_NAMES = 200

export function readStore(value: unknown): SyncedStore {
  if (!isStoreId(value)) throw new InvalidInput('Unknown store.')
  return value
}

export function readGameId(value: unknown): string {
  if (!isGameId(value)) throw new InvalidInput('Unknown game.')
  return value
}

export function readAction(value: unknown): GameAction {
  if (!(ACTIONS as readonly unknown[]).includes(value)) throw new InvalidInput('Unknown action.')
  return value as GameAction
}

/** A title as the user wants to see it. */
export function readTitle(value: unknown): string {
  const title = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (!title || title.length > 120 || /[\x00-\x1f]/.test(title)) throw new InvalidInput('The name needs 1 to 120 characters.')
  return title
}

export function readAppId(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) throw new InvalidInput('Unknown game on Steam.')
  return value
}

export function readToken(value: unknown): string {
  if (typeof value !== 'string' || value.length > 64) throw new InvalidInput('Choose the program again.')
  return value
}

export function readCollectionName(value: unknown): string {
  const name = parseCollectionName(value)
  if (name === undefined) throw new InvalidInput('Collection names need 1 to 60 characters.')
  return name
}

export function readCollection(value: unknown): Collection {
  const { name } = readFields(value, ['name', 'automatic', 'hdr', 'gamePass', 'automations'])
  readCollectionName(name)
  const collection = parseCollection(value)
  if (!collection) throw new InvalidInput('One of the rules is not valid.')
  return collection
}

export function readGameIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) throw new InvalidInput('Select at least one game.')
  if (value.length > MAX_GAMES) throw new InvalidInput('You can change up to 5,000 games at a time.')
  return [...new Set(value.map(readGameId))]
}

export function readUserDataChange(value: unknown): UserDataChange {
  const flags = ['favourite', 'hidden', 'finished', 'noFocus'] as const
  const lists = ['addToCollections', 'removeFromCollections', 'excludeFrom', 'includeIn'] as const
  const fields = readFields(value, [...flags, ...lists, 'hdr', 'isGame', 'automations'])
  const change: UserDataChange = {}
  for (const key of flags) if (fields[key] !== undefined) change[key] = readBoolean(fields[key])
  for (const key of lists) if (fields[key] !== undefined) change[key] = readNames(fields[key])
  for (const key of ['hdr', 'isGame'] as const) if (fields[key] !== undefined) change[key] = fields[key] === null ? null : readBoolean(fields[key])
  if (fields.automations !== undefined) change.automations = readSwitches(fields.automations)
  if (Object.keys(change).length === 0) throw new InvalidInput('That change is not valid.')
  return change
}

/** Automations by id. null: follow the collections again. */
function readSwitches(value: unknown): Record<string, boolean | null> {
  const entries = typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.entries(value) : []
  if (entries.length === 0 || entries.length > MOST_AUTOMATIONS || !entries.every(([id]) => isAutomationId(id))) throw new InvalidInput('Unknown automation.')
  return Object.fromEntries(entries.map(([id, on]) => [id, on === null ? null : readBoolean(on)]))
}

/** A store where the user can sign in. */
export function readAccountStore(value: unknown): AccountStore {
  if (!isAccountStore(value)) throw new InvalidInput('Unknown store.')
  return value
}

const SWITCHES = ['startInTray', 'closeToTray', 'minimiseToTray', 'checkUpdates', 'gamePassCatalogue', 'hasGamePass', 'animatedArt', 'focusMode', 'focusFade', 'controller', 'emulators'] as const

export function readSettingsPatch(value: unknown): Partial<Settings> {
  const { market, language, hdrOffAfter, gameLengths, countPlaytime, theme, accent, coverEffect, overlay, overlayLayouts, overlayLayout, hiddenStores, focusShortcut, focusApps, deals, ...switches } = readFields(value, ['market', 'language', 'hdrOffAfter', 'gameLengths', 'countPlaytime', 'theme', 'accent', 'coverEffect', 'overlay', 'overlayLayouts', 'overlayLayout', 'hiddenStores', 'focusShortcut', 'focusApps', 'deals', ...SWITCHES])
  const patch: Partial<Settings> = {}
  if (hdrOffAfter !== undefined) patch.hdrOffAfter = readBoolean(hdrOffAfter)
  if (gameLengths !== undefined) patch.gameLengths = readBoolean(gameLengths)
  if (countPlaytime !== undefined) patch.countPlaytime = readBoolean(countPlaytime)
  for (const key of SWITCHES) if (switches[key] !== undefined) patch[key] = readBoolean(switches[key])
  if (hiddenStores !== undefined) {
    if (!Array.isArray(hiddenStores) || !hiddenStores.every(isStoreId)) throw new InvalidInput('Unknown store.')
    patch.hiddenStores = [...new Set(hiddenStores)]
  }
  if (focusShortcut !== undefined) {
    if (focusShortcut !== '' && !isShortcut(focusShortcut)) throw new InvalidInput('That shortcut is not valid.')
    patch.focusShortcut = focusShortcut
  }
  if (focusApps !== undefined) {
    patch.focusApps = parseFocusApps(focusApps)
    if (!Array.isArray(focusApps) || patch.focusApps.length !== focusApps.length) throw new InvalidInput(`Choose up to ${MAX_FOCUS_APPS} different apps.`)
  }
  if (market !== undefined) {
    const upper = typeof market === 'string' ? market.toUpperCase() : market
    if (!isMarket(upper)) throw new InvalidInput('The region must be a two-letter code, for example US.')
    patch.market = upper
  }
  if (deals !== undefined) {
    const fields = Object.entries(readFields(deals, ['market', 'currency'])).filter(([, one]) => one !== undefined)
    patch.deals = parseDealSettings(deals)
    if (Object.keys(patch.deals).length !== fields.length) throw new InvalidInput('That choice for prices is not known.')
  }
  if (language !== undefined) {
    const lower = typeof language === 'string' ? language.toLowerCase() : language
    if (!isLanguage(lower)) throw new InvalidInput('The language must look like en-us.')
    patch.language = lower
  }
  if (theme !== undefined) {
    if (!isThemeChoice(theme)) throw new InvalidInput('Unknown theme.')
    patch.theme = theme
  }
  if (accent !== undefined) {
    if (!isAccent(accent)) throw new InvalidInput('Unknown accent colour.')
    patch.accent = accent
  }
  if (coverEffect !== undefined) {
    if (!isCoverEffect(coverEffect)) throw new InvalidInput('Unknown cover animation.')
    patch.coverEffect = coverEffect
  }
  if (overlay !== undefined) {
    patch.overlay = parseOverlay(overlay)
    if (!patch.overlay) throw new InvalidInput('That overlay is not valid.')
  }
  if (overlayLayouts !== undefined) {
    patch.overlayLayouts = parseLayouts(overlayLayouts)
    if (!Array.isArray(overlayLayouts) || patch.overlayLayouts.length !== overlayLayouts.length) throw new InvalidInput('One of the layouts is not valid.')
  }
  if (overlayLayout !== undefined) {
    if (!isLayoutId(overlayLayout)) throw new InvalidInput('That layout is not valid.')
    patch.overlayLayout = overlayLayout
  }
  return patch
}

export function readOverlayLook(value: unknown): LayoutConfig {
  const look = parseLayoutConfig(value)
  if (!look) throw new InvalidInput('That overlay is not valid.')
  return look
}

/** The name of its program, and nothing that could lead to another folder. */
export function readProgram(value: unknown): string {
  if (!isProgram(value)) throw new InvalidInput('Unknown game.')
  return value
}

export function readGameAnswer(value: unknown): GameAnswer {
  const answer = GAME_ANSWERS.find((known) => known === value)
  if (!answer) throw new InvalidInput('Unknown action.')
  return answer
}

export function readDealQuery(value: unknown): DealQuery {
  const { title, shopId, minDiscount, topPrice, sort, page } = readFields(value, ['title', 'shopId', 'minDiscount', 'topPrice', 'sort', 'page'])
  const [discount, price] = [DISCOUNTS.find((known) => known === minDiscount), TOP_PRICES.find((known) => known === topPrice)]
  const isPage = Number.isInteger(page) && (page as number) >= 0 && (page as number) < 50
  if (discount === undefined || price === undefined || !isPage || typeof sort !== 'string' || !Object.hasOwn(DEAL_SORTS, sort) || (shopId !== undefined && !isGameNumber(shopId))) {
    throw new InvalidInput('That search is not valid.')
  }
  return { title: title === '' ? '' : readTitle(title), ...(shopId !== undefined && { shopId }), minDiscount: discount, topPrice: price, sort: sort as DealSort, page: page as number }
}

export function readGameNumbers(value: unknown): GameNumbers {
  const { gameId, steamAppId } = readFields(value, ['gameId', 'steamAppId'])
  const ids = [gameId, steamAppId].filter((id) => id !== undefined)
  if (ids.length === 0 || !ids.every(isGameNumber)) throw new InvalidInput('Unknown game.')
  return { ...(isGameNumber(gameId) && { gameId }), ...(isGameNumber(steamAppId) && { steamAppId }) }
}

/** The address is built from this later, and checked once more there. */
export function readDealLink(value: unknown): DealLink {
  const { to, id, page, appId, title } = readFields(value, ['to', 'id', 'page', 'appId', 'title'])
  if (to === 'deal' && isDealId(id) && (appId === undefined || isGameNumber(appId))) return { to, id, ...(appId && { appId }) }
  if (to === 'game' && isDealId(id)) return { to, id }
  if (to === 'giveaway' && isPageName(page)) return { to, page }
  if (to === 'steam' && isGameNumber(appId)) return { to, appId }
  // Names in stores can be longer than the ones that the user types.
  if (to === 'history' && (appId === undefined || isGameNumber(appId))) return { to, title: readTitle(typeof title === 'string' ? title.slice(0, 120) : title), ...(appId && { appId }) }
  const fixed = FIXED_PAGES.find((known) => known === to)
  if (fixed) return { to: fixed }
  throw new InvalidInput('That page cannot be opened.')
}

export function readWishChange(value: unknown): WishChange {
  const { add, remove, target, of, pass, unpass } = readFields(value, ['add', 'remove', 'target', 'of', 'pass', 'unpass'])
  const game = add !== undefined ? parsePricedGame(add) : undefined
  if (game) return { add: game }
  if (isWishId(remove)) return { remove }
  const passed = pass !== undefined ? parsePricedGame(pass) : undefined
  if (passed) return { pass: passed }
  if (isWishId(unpass)) return { unpass }
  const wanted = target === null ? null : parseTarget(target)
  if (isWishId(of) && wanted !== undefined) return { target: wanted, of }
  throw new InvalidInput('That change is not valid.')
}

/** An id from the last list. The main process knows which folder it stands for. */
export function readLeftoverId(value: unknown): string {
  if (!isLeftoverId(value)) throw new InvalidInput('Unknown folder.')
  return value
}

export function readLeftoverIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_GAMES) throw new InvalidInput('Select at least one item.')
  return [...new Set(value.map(readLeftoverId))]
}

/** Stands for a mod, a set, a place or a chosen archive. */
export function readModId(value: unknown): string {
  if (!isModId(value)) throw new InvalidInput('This list is not up to date. Try again.')
  return value
}
export const readModPlace = (value: unknown): string => (value === OTHER_PLACE ? value : readModId(value))

export function readModName(value: unknown): string {
  const name = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  if (name === '' || name.length > 80 || /[\x00-\x1f]/.test(name)) throw new InvalidInput('Names need 1 to 80 characters.')
  return name
}

function readModIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_GAMES) throw new InvalidInput('Select at least one mod.')
  return [...new Set(value.map(readModId))]
}
export function readModChange(value: unknown): ModChange {
  const { do: what, id, on, ids, name, token, winner, loser, colour, text, fileId, how } = readFields(value, ['do', 'id', 'on', 'ids', 'name', 'token', 'winner', 'loser', 'colour', 'text', 'fileId', 'how'])
  switch (what) {
    case 'switch':
    case 'quiet':
      return { do: what, ids: readModIds(ids), on: readBoolean(on) }
    case 'remove':
      return { do: what, ids: readModIds(ids) }
    case 'goBack':
    case 'useSet':
    case 'deleteSet':
    case 'deleteCategory':
      return { do: what, id: readModId(id) }
    case 'order':
      if (!Array.isArray(ids) || ids.length > MAX_GAMES) break
      return { do: what, ids: ids.map(readModId) }
    case 'saveSet':
      return { do: what, name: readModName(name) }
    case 'renameSet':
    case 'copySet':
      return { do: what, id: readModId(id), name: readModName(name) }
    case 'inSet':
      return { do: what, id: readModId(id), ids: readModIds(ids), on: readBoolean(on) }
    case 'importSet':
      return { do: what, token: readModId(token), name: readModName(name) }
    case 'win':
      return { do: what, winner: readModId(winner), loser: readModId(loser) }
    case 'category':
      return { do: what, ids: readModIds(ids), ...(name !== undefined && { name: readModName(name) }) }
    case 'editCategory': {
      const known = CATEGORY_COLOURS.find((one) => one === colour)
      if (!known) break
      return { do: what, name: readModName(name), colour: known, ...(id !== undefined && { id: readModId(id) }) }
    }
    case 'notes':
      if (typeof text !== 'string' || text.length > MOST_MOD_NOTE) throw new InvalidInput(`Notes can have up to ${MOST_MOD_NOTE.toLocaleString('en')} characters.`)
      return { do: what, id: readModId(id), text: text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f]/g, '').trim() }
    case 'skip':
      return { do: what, id: readModId(id), ...(fileId !== undefined && { fileId: readNexusNumber(fileId) }) }
    case 'found':
      if (how !== 'off' && how !== 'on' && how !== 'delete' && how !== 'takeOver') break
      return { do: what, id: readModId(id), how }
    case 'allOff':
    case 'repair':
    case 'undo':
    case 'tidy':
    case 'forget':
      return { do: what }
  }
  throw new InvalidInput('That change is not valid.')
}

export function readPluginsChange(value: unknown): PluginsChange {
  const { do: what, at, plugins } = readFields(value, ['do', 'at', 'plugins'])
  if (what === 'undo') return { do: what }
  if (what !== 'save' || typeof at !== 'string' || !/^(?:none|[0-9a-f]{64})$/.test(at) || !Array.isArray(plugins) || plugins.length > MAX_GAMES) throw new InvalidInput('That change is not valid.')
  return {
    do: what, at,
    plugins: plugins.map((one) => {
      const { name, on } = readFields(one, ['name', 'on'])
      if (typeof name !== 'string' || !name || name.length > 260 || /[\x00-\x1f\\/:*?"<>|]/.test(name)) throw new InvalidInput('That change is not valid.')
      return { name, on: readBoolean(on) }
    })
  }
}

export function readIfChanged(value: unknown): IfChanged | undefined {
  if (value !== undefined && value !== 'keep' && value !== 'replace') throw new InvalidInput('That choice is not valid.')
  return value
}

export function readModLink(value: unknown): ModLink {
  const { to, item } = readFields(value, ['to', 'item'])
  if (to === 'item' && typeof item === 'string' && /^[1-9]\d{0,19}$/.test(item)) return { to, item }
  if (to === 'workshop' || to === 'folder' || to === 'kept') return { to }
  throw new InvalidInput('That page cannot be opened.')
}

export function readModPicks(value: unknown): Picks {
  if (!arePicks(value)) throw new InvalidInput('These choices are not valid.')
  return value
}
export function readPicturePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1000) throw new InvalidInput('That picture is not known.')
  return value
}

export function readNexusKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : ''
  if (!isNexusKey(key)) throw new InvalidInput('That does not look like a key of Nexus Mods. Copy the whole Personal API Key from the page with your keys there.')
  return key
}
export function readNexusNumber(value: unknown): number {
  if (!isNumber(value)) throw new InvalidInput('That is not on Nexus Mods.')
  return value
}
const NOT_VALID = 'That search is not valid.'
function readWords(value: unknown): string {
  if (typeof value !== 'string' || value.length > 100) throw new InvalidInput(NOT_VALID)
  return value.replace(/[\s\x00-\x1f]+/g, ' ').trim()
}
function readPageNumber(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 0 || (value as number) > 400) throw new InvalidInput(NOT_VALID)
  return value as number
}
const isKey = <T extends object>(of: T, value: unknown): value is keyof T => typeof value === 'string' && Object.hasOwn(of, value)
function readChosen(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MOST_CHOSEN || !value.every((one) => typeof one === 'string' && one !== '' && one.length <= 100)) throw new InvalidInput(NOT_VALID)
  return [...new Set(value as string[])]
}
export function readNexusQuery(value: unknown): NexusQuery {
  const { from, search, author, categories, tags, noTags, languages, period, size, downloads, likes, direct, hideMine, sort, turned, seed, page } =
    readFields(value, ['from', 'search', 'author', 'categories', 'tags', 'noTags', 'languages', 'period', 'size', 'downloads', 'likes', 'direct', 'hideMine', 'sort', 'turned', 'seed', 'page'])
  const number = (one: unknown, most: number): number => {
    if (!Number.isSafeInteger(one) || (one as number) < 1 || (one as number) > most) throw new InvalidInput(NOT_VALID)
    return one as number
  }
  if ((from !== 'all' && from !== 'saved' && from !== 'recent') || !isKey(NEXUS_SORTS, sort)) throw new InvalidInput(NOT_VALID)
  const { min, max } = readFields(size, ['min', 'max'])
  let since: NexusQuery['period']
  if (period !== undefined) {
    const { of, days } = readFields(period, ['of', 'days'])
    if (of !== 'updated' && of !== 'added') throw new InvalidInput(NOT_VALID)
    since = { of, days: number(days, 10_000) }
  }
  return {
    from, search: readWords(search), author: readWords(author), categories: readChosen(categories), tags: readChosen(tags), noTags: readChosen(noTags), languages: readChosen(languages), sort: sort as NexusSort, page: readPageNumber(page),
    size: { ...(min !== undefined && { min: number(min, 1_000_000) }), ...(max !== undefined && { max: number(max, 1_000_000) }) }, ...(since && { period: since }),
    ...(downloads !== undefined && { downloads: number(downloads, 1e9) }), ...(likes !== undefined && { likes: number(likes, 1e9) }), ...(seed !== undefined && { seed: number(seed, 2 ** 31 - 1) }),
    ...(direct === true && { direct }), ...(hideMine === true && { hideMine }), ...(turned === true && { turned })
  }
}
export function readCollectionQuery(value: unknown): CollectionQuery {
  const { search, sort, page } = readFields(value, ['search', 'sort', 'page'])
  if (!isKey(COLLECTION_SORTS, sort)) throw new InvalidInput(NOT_VALID)
  return { search: readWords(search), sort: sort as CollectionSort, page: readPageNumber(page) }
}
export function readSlug(value: unknown): string {
  if (!isSlug(value)) throw new InvalidInput('That collection is not known.')
  return value
}
function readNexusGame(value: unknown): NexusGame {
  const { id, domain, name, mods } = readFields(value, ['id', 'domain', 'name', 'mods'])
  if (!isDomain(domain) || typeof name !== 'string' || !name || name.length > 200 || !Number.isSafeInteger(mods)) throw new InvalidInput('That game is not on Nexus Mods.')
  return { id: readNexusNumber(id), domain, name, mods: mods as number }
}
export function readNexusChange(value: unknown): NexusChange {
  const { do: what, on, gameId, game, id, mod, to, every, modId: number, items } = readFields(value, ['do', 'on', 'gameId', 'game', 'id', 'mod', 'to', 'every', 'modId', 'items'])
  switch (what) {
    case 'every':
      if (!isKey(NEXUS_EVERY, every)) break
      return { do: what, every: every as NexusEvery }
    case 'save':
      return { do: what, gameId: readGameId(gameId), modId: readNexusNumber(number), on: readBoolean(on) }
    case 'forgetRecent':
      return { do: what, gameId: readGameId(gameId) }
    case 'queue':
      if (!Array.isArray(items) || items.length === 0 || items.length > MOST_QUEUED) throw new InvalidInput('Select at least one mod.')
      return {
        do: what, gameId: readGameId(gameId),
        items: items.map((one) => {
          const { modId, fileId, name, updates } = readFields(one, ['modId', 'fileId', 'name', 'updates'])
          return { modId: readNexusNumber(modId), name: typeof name === 'string' ? name.slice(0, 200) : '', ...(fileId !== undefined && { fileId: readNexusNumber(fileId) }), ...(updates !== undefined && { updates: readModId(updates) }) }
        })
      }
    case 'unqueue':
      return { do: what, gameId: readGameId(gameId), ...(id !== undefined && { id: readModId(id) }) }
    case 'goOn':
      return { do: what, ...(id !== undefined && { id: readModId(id) }) }
    case 'adult':
    case 'links':
      return { do: what, on: readBoolean(on) }
    case 'game':
      return { do: what, gameId: readGameId(gameId), ...(game !== undefined && { game: readNexusGame(game) }) }
    case 'cancel':
      return { do: what, id: readModId(id) }
    case 'offer':
      return { do: what, id: readModId(id), ...(gameId !== undefined && { gameId: readGameId(gameId) }) }
    case 'link': {
      const base = { do: what, gameId: readGameId(gameId), mod: readModId(mod) } as const
      if (to === undefined) return base
      const { modId, fileId } = readFields(to, ['modId', 'fileId'])
      return { ...base, to: { modId: readNexusNumber(modId), fileId: readNexusNumber(fileId) } }
    }
  }
  throw new InvalidInput('That change is not valid.')
}
export function readNexusLink(value: unknown): NexusLink {
  const { to, gameId, modId, fileId, slug } = readFields(value, ['to', 'gameId', 'modId', 'fileId', 'slug'])
  switch (to) {
    case 'collection':
      return { to, gameId: readGameId(gameId), slug: readSlug(slug) }
    case 'keys':
    case 'account':
    case 'home':
    case 'defaults':
      return { to }
    case 'game':
      return { to, gameId: readGameId(gameId) }
    case 'mod':
      return { to, gameId: readGameId(gameId), modId: readNexusNumber(modId) }
    case 'file':
      return { to, gameId: readGameId(gameId), modId: readNexusNumber(modId), fileId: readNexusNumber(fileId) }
  }
  throw new InvalidInput('That page cannot be opened.')
}

export function readSteamApiKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : ''
  if (!/^[0-9a-f]{32}$/i.test(key)) throw new InvalidInput('A Steam Web API key has 32 letters and digits.')
  return key
}

function readNames(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_NAMES) throw new InvalidInput('That change is not valid.')
  return value.map(readCollectionName)
}

export function readBoolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new InvalidInput('That change is not valid.')
  return value
}

export function readFields(value: unknown, allowed: string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || !Object.keys(value).every((key) => allowed.includes(key))) {
    throw new InvalidInput('That change is not valid.')
  }
  return value as Record<string, unknown>
}
