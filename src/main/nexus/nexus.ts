import { randomBytes } from 'node:crypto'
import { rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { Found } from '../../shared/deals'
import type { ModAnswer, ModPickResult } from '../../shared/mods'
import { NO_FILTERS, type CollectionDetails, type CollectionQuery, type NexusChange, type NexusCollections, type NexusDetails, type NexusDownload, type NexusFile, type NexusGame, type NexusLink, type NexusMatch, type NexusMod, type NexusOffer, type NexusOrigin, type NexusPage, type NexusQuery, type NexusQueued, type NexusState } from '../../shared/nexus'
import { titleKey } from '../../shared/titles'
import type { Game, Result } from '../../shared/types'
import type { SecretFile } from '../auth/secret-file'
import { describeError } from '../errors'
import type { Mods, Origin } from '../mods/mods'
import { isNumber, type Learned } from '../mods/record'
import { asArray, asObject } from '../providers/system'
import { NexusApi, NexusError, type ApiOptions } from './api'
import { addressesIn, download } from './download'
import type { NexusKey } from './key'
import type { NxmLinks } from './links'
import { guesses, matchGame } from './match'
import { parseNxm, type NxmLink } from './nxm'
import { Later, NeedsChoice, NexusQueue } from './queue'
import { COLLECTION_FIELDS, FILE_FIELDS, MOD_FIELDS, newerFile, plainFile, readChanges, readCollection, readCollections, readDetails, readFiles, readGame, readLearned, readPage, readTrending, type ReadFile } from './read'
import { MOST_LATER, MOST_RECENT, type SavedNexus } from './saved'
import { askFor, askForCollections, sift, type Around } from './search'

export interface NexusOptions extends Omit<ApiOptions, 'onLimits'> {
  file: Pick<SecretFile<NexusKey>, 'version' | 'read' | 'save' | 'assertCanEncrypt' | 'delete' | 'flush'>
  saved: { load(): Promise<SavedNexus>; save(saved: SavedNexus): Promise<void> }
  /** The app's own folder for files that are on their way. */
  folder: string
  games(): Game[]
  mods: Pick<Mods, 'pickFile' | 'modsOf' | 'link' | 'refusal' | 'learn'>
  /** Missing where Windows cannot start this copy of the app. */
  links?: NxmLinks
  chooseArchive(): Promise<string | undefined>
  gameOpen(): Promise<boolean>
  openUri(address: string): Promise<void>
  onChange(): void
}

const SITE = 'https://www.nexusmods.com'
const PAGE_SIZE = 24
const DAY_MS = 24 * 60 * 60_000
const TELL_EVERY_MS = 400
const MOST_DOWNLOADS = 20
/** So many mods in one question. */
const MOST_AT_ONCE = 50
const NO_KEY = 'Add your key for Nexus Mods first, under Settings in the Mods tab.'
const REJECTED = 'Nexus Mods does not accept your key any more. Add a new one under Settings in the Mods tab.'

/** What the page sees, and what only this process knows. */
interface Running {
  shown: NexusDownload
  game: NexusGame
  file: ReadFile
  path: string
  stop: AbortController
  origin: Origin
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const newId = (): string => randomBytes(6).toString('hex')

const MODS = `query($filter: ModsFilter, $postFilter: ModsFilter, $facets: ModsFacet, $sort: [ModsSort!], $offset: Int, $count: Int) { mods(filter: $filter, postFilter: $postFilter, facets: $facets, sort: $sort, offset: $offset, count: $count) { totalCount facetsData nodes { ${MOD_FIELDS} } } }`
const FACETS = { categoryName: [], tag: [], languageName: [] }
const NEEDS = 'modRequirements { nexusRequirements(count: 50) { nodes { modId modName notes externalRequirement gameId } } dlcRequirements { gameExpansion { name } } }'
const GAMES = 'query($filter: GamesSearchFilter) { games(filter: $filter, count: 40) { nodes { id name domainName modCount } } }'
const GAME = 'query($domain: String) { game(domainName: $domain) { id name domainName modCount } }'
const MOD = `query($mod: ID!, $game: ID!) { mod(modId: $mod, gameId: $game) { ${MOD_FIELDS} description directDownloadEnabled ${NEEDS} } }`
const LEARN = `query($ids: [CompositeDomainWithIdInput!]!) { legacyModsByDomain(ids: $ids, count: ${MOST_AT_ONCE}) { nodes { modId tags { name } modCategory { name } ${NEEDS} } } }`
const COLLECTIONS = `query($filter: CollectionsSearchFilter, $sort: [CollectionsSearchSort!], $offset: Int, $count: Int) { collectionsV2(filter: $filter, sort: $sort, offset: $offset, count: $count) { totalCount nodes { ${COLLECTION_FIELDS} } } }`
const COLLECTION = 'query($slug: String, $domain: String, $adult: Boolean) { collectionRevision(slug: $slug, domainName: $domain, viewAdultContent: $adult) { revisionNumber totalSize installationInfo gameVersions { reference } externalResources { name optional } modFiles { fileId optional version file { fileId name version sizeInBytes modId category game { id } mod { modId name author status thumbnailUrl modCategory { name } } } } } }'
const FILES = `query($mod: ID!, $game: ID!) { modFiles(modId: $mod, gameId: $game) { ${FILE_FIELDS} } }`
const HASH = 'query($md5: String!) { fileHash(md5: $md5) { modFileId gameId modFile { modId } } }'

/** Mods from Nexus Mods: finding them, loading them with the rules of the site, and knowing when there is a newer one. Adding them is the work of `Mods`. */
export class Nexus {
  private readonly api: NexusApi
  private account: NexusState['account'] = 'none'
  private readonly downloads = new Map<string, Running>()
  private offer?: NexusOffer & { link: NxmLink; game_: NexusGame; mod_: NexusMod & { learned: Learned }; file_: ReadFile }
  private note?: string
  /** One file after another. */
  private line: Promise<void> = Promise.resolve()
  private readonly queue: NexusQueue
  /** Mods that a list or a page has shown, by game and number, so that one can be saved for later as it was. */
  private readonly shown = new Map<string, NexusMod>()
  private isKnown = false
  private closed = false
  private toldAt = 0

  private constructor(private readonly options: NexusOptions, private saved: SavedNexus) {
    this.api = new NexusApi({ ...options, onLimits: () => options.onChange() })
    this.queue = new NexusQueue({
      isBusy: (gameId) => this.closed || [...this.downloads.values()].some(({ shown }) => shown.gameId === gameId && (shown.step === 'site' || shown.step === 'link' || shown.step === 'loading' || shown.step === 'checking')),
      isHere: (item) => this.isHere(item),
      start: (item) => this.startQueued(item),
      onChange: () => options.onChange()
    })
  }

  static async open(options: NexusOptions): Promise<Nexus> {
    const nexus = new Nexus(options, await options.saved.load())
    await rm(options.folder, { recursive: true, force: true }).catch(() => undefined)
    await nexus.learn()
    await options.links?.look().catch(() => undefined)
    return nexus
  }

  async close(): Promise<void> {
    this.closed = true
    for (const { stop } of this.downloads.values()) stop.abort()
    await Promise.race([this.line, new Promise((resolve) => setTimeout(resolve, 5_000).unref())])
    await rm(this.options.folder, { recursive: true, force: true }).catch(() => undefined)
    await this.options.file.flush()
  }

  get state(): NexusState {
    const { limits } = this.api
    const updates: NexusState['updates'] = {}
    const checked: NexusState['checked'] = {}
    const behind: NexusState['behind'] = {}
    for (const [gameId, { at, found }] of Object.entries(this.saved.checked)) {
      checked[gameId] = at
      for (const { id, nexus, quiet, skip } of this.options.mods.modsOf(gameId)) {
        const update = found[id]
        if (!update || update.from !== nexus?.fileId || quiet || skip === update.fileId) continue
        const { from: _, ...rest } = update
        updates[id] = rest
        behind[gameId] = (behind[gameId] ?? 0) + 1
      }
    }
    const { offer, note } = this
    const { links } = this.options
    return {
      account: this.account, adult: this.saved.adult, every: this.saved.every, downloads: [...this.downloads.values()].map(({ shown }) => shown), updates, behind, checked,
      queue: this.queue.items, ...(this.queue.paused && { paused: this.queue.paused }), saved: Object.fromEntries(Object.entries(this.saved.later).map(([gameId, mods]) => [gameId, mods.map(({ modId }) => modId)])),
      ...(Object.keys(limits).length > 0 && { limits }), ...(links?.state && { links: links.state }),
      ...(offer && { offer: { id: offer.id, mod: offer.mod, file: offer.file, game: offer.game, gameIds: offer.gameIds } }), ...(note && { note })
    }
  }

  // The key

  /** Asks Nexus Mods first, so that a wrong key is not kept. Its answer has the name and email of the user, which go no further. */
  async setKey(key: string): Promise<Result> {
    const { file } = this.options
    const { version } = file
    let premium: boolean
    try {
      await file.assertCanEncrypt()
      this.api.forget()
      premium = await this.askAccount(key)
    } catch (error) {
      if (isRejected(error)) return fail('Nexus Mods did not accept this key. Check it and try again.')
      return fail(error instanceof Error ? error.message : 'The key could not be checked.')
    }
    try {
      await file.save({ key, premium }, version)
    } catch (error) {
      await file.delete().catch(() => undefined)
      await this.learn()
      this.options.onChange()
      return fail(error instanceof Error ? error.message : 'The key could not be saved.')
    }
    this.isKnown = true
    await this.learn()
    this.options.onChange()
    return { ok: true }
  }

  async removeKey(): Promise<Result> {
    try {
      await this.options.file.delete()
    } catch {
      return fail('The saved key could not be deleted. Close the app and try again.')
    }
    this.api.forget()
    this.queue.items = []
    for (const [id, { shown }] of this.downloads) if (shown.step !== 'ready') await this.drop(id)
    await this.learn()
    this.options.onChange()
    return { ok: true }
  }

  private async learn(): Promise<NexusKey | undefined> {
    const saved = await this.options.file.read().catch(() => 'unreadable' as const)
    this.account = saved === undefined ? 'none' : saved === 'unreadable' || saved.expired ? 'expired' : saved.premium ? 'premium' : 'free'
    return saved === 'unreadable' || saved?.expired ? undefined : saved
  }

  private async askAccount(key: string): Promise<boolean> {
    const answer = asObject(await this.api.get('/v1/users/validate.json', key, 0))
    if (!isNumber(answer.user_id)) throw new NexusError('Nexus Mods gave an answer that the app cannot read. Try again later.')
    return answer.is_premium === true
  }

  /** Asks something that needs the key. */
  private async withKey(path: string, minutes: number): Promise<unknown> {
    const { file } = this.options
    const saved = await this.learn()
    if (!saved) throw new NexusError(this.account === 'expired' ? REJECTED : NO_KEY)
    const { version } = file
    try {
      if (!this.isKnown) {
        // Premium can begin or end. This one does not count against the limits.
        this.isKnown = true
        const premium = await this.askAccount(saved.key).catch((error: unknown) => {
          if (isRejected(error)) throw error
          this.isKnown = false
          return saved.premium
        })
        if (premium !== saved.premium && file.version === version) {
          await file.save({ ...saved, premium }, version).catch(() => undefined)
          await this.learn()
          this.options.onChange()
          return await this.api.get(path, saved.key, minutes)
        }
      }
      return await this.api.get(path, saved.key, minutes)
    } catch (error) {
      if (!isRejected(error)) throw error
      if (file.version === version) {
        await file.save({ ...saved, expired: true }, version).catch(() => undefined)
        this.account = 'expired'
        this.options.onChange()
      }
      throw new NexusError(REJECTED)
    }
  }

  // Finding

  private async found<T>(ask: () => Promise<T>): Promise<Found<T>> {
    try {
      return { ok: true, data: await ask(), at: this.options.now() }
    } catch (error) {
      if (!(error instanceof NexusError)) console.error(`Nexus Mods: ${describeError(error)}`)
      return fail(error instanceof NexusError ? error.message : 'That did not work. Try again.')
    }
  }

  private title(gameId: string): string {
    const title = this.options.games().find(({ id }) => id === gameId)?.title
    if (!title) throw new NexusError('This game is no longer in your library.')
    return title
  }

  private async search(words: string[]): Promise<NexusGame[]> {
    const { games } = await this.api.query(GAMES, { filter: { op: 'OR', name: words.map((value) => ({ value, op: 'WILDCARD' })) } }, 24 * 60)
    return asArray(asObject(games).nodes).flatMap((one) => readGame(one) ?? [])
  }

  match(gameId: string): Promise<Found<NexusMatch>> {
    return this.found(async () => {
      const known = this.saved.games[gameId]
      if (known) {
        const { chosen, ...game } = known
        return { game, ...(chosen && { chosen }), others: [] }
      }
      const title = this.title(gameId)
      const result = matchGame(title, await this.search(guesses(title)))
      if (result.game) await this.keep({ games: { ...this.saved.games, [gameId]: result.game } })
      return result
    })
  }

  findGames(text: string): Promise<Found<NexusGame[]>> {
    return this.found(async () => {
      const games = await this.search([text, ...guesses(text)])
      const { game, others } = matchGame(text, games)
      return [...(game ? [game] : []), ...others]
    })
  }

  private async gameOf(gameId: string): Promise<NexusGame> {
    const result = await this.match(gameId)
    if (!result.ok) throw new NexusError(result.error)
    if (!result.data.game) throw new NexusError('Choose first which game this is on Nexus Mods.')
    return result.data.game
  }

  findMods(gameId: string, query: NexusQuery): Promise<Found<NexusPage>> {
    return this.found(async () => {
      const game = await this.gameOf(gameId)
      const { from, page, sort } = query
      const mine = this.options.mods.modsOf(gameId).flatMap(({ nexus }) => (nexus?.domain === game.domain ? [nexus.modId] : []))
      const around: Around = { gameId: game.id, adult: this.saved.adult, now: this.options.now(), mine }
      if (from !== 'all') {
        const mods = sift((from === 'saved' ? this.saved.later : this.saved.recent)[gameId] ?? [], query, around)
        return { mods, total: mods.length }
      }
      const trending = sort === 'trending' ? readTrending(await this.withKey(`/v1/games/${game.domain}/mods/trending.json`, 30)) : undefined
      if (trending?.length === 0) return { mods: [] }
      const { mods } = await this.api.query(MODS, { ...askFor(query, { ...around, ...(trending && { only: trending }) }), facets: page === 0 ? FACETS : undefined, offset: page * PAGE_SIZE, count: PAGE_SIZE }, 5)
      const { mods: all, ...result } = readPage(mods, page, PAGE_SIZE)
      const list = all.filter(({ adult, modId }) => (this.saved.adult || !adult) && !(query.hideMine && mine.includes(modId)))
      this.remember(gameId, list)
      return { ...result, mods: trending ? list.toSorted((a, b) => trending.indexOf(a.modId) - trending.indexOf(b.modId)) : list }
    })
  }

  private remember(gameId: string, mods: NexusMod[]): void {
    for (const mod of mods) {
      this.shown.delete(`${gameId} ${mod.modId}`)
      this.shown.set(`${gameId} ${mod.modId}`, mod)
    }
    for (const id of this.shown.keys()) if (this.shown.size > 1000) this.shown.delete(id)
      else break
  }

  findCollections(gameId: string, query: CollectionQuery): Promise<Found<NexusCollections>> {
    return this.found(async () => {
      const game = await this.gameOf(gameId)
      const { collectionsV2 } = await this.api.query(COLLECTIONS, { ...askForCollections(query, game.domain, this.saved.adult), offset: query.page * PAGE_SIZE, count: PAGE_SIZE }, 10)
      const result = readCollections(collectionsV2, query.page, PAGE_SIZE)
      return { ...result, collections: result.collections.filter(({ adult }) => this.saved.adult || !adult) }
    })
  }

  collection(gameId: string, slug: string): Promise<Found<CollectionDetails>> {
    return this.found(async () => {
      const game = await this.gameOf(gameId)
      const { collectionRevision } = await this.api.query(COLLECTION, { slug, domain: game.domain, adult: this.saved.adult }, 30)
      const details = readCollection(collectionRevision, game.id)
      if (!details) throw new NexusError('This collection is not on Nexus Mods any more.')
      const mine = this.options.mods.modsOf(gameId).flatMap(({ nexus }) => (nexus?.domain === game.domain ? [nexus] : []))
      const files = new Set(mine.map(({ fileId }) => fileId))
      const mods = new Set(mine.map(({ modId }) => modId))
      return { ...details, mods: details.mods.map((mod) => (mods.has(mod.modId) ? { ...mod, have: files.has(mod.fileId) ? ('file' as const) : ('mod' as const) } : mod)) }
    })
  }

  private async filesOf(game: NexusGame, modId: number, minutes = 10): Promise<ReadFile[]> {
    return readFiles((await this.api.query(FILES, { mod: String(modId), game: String(game.id) }, minutes)).modFiles)
  }
  private async pageOf(game: NexusGame, modId: number): Promise<Omit<NexusDetails, 'changes'> & { all: ReadFile[]; learned: Learned }> {
    const { mod } = await this.api.query(MOD, { mod: String(modId), game: String(game.id) }, 10)
    const all = await this.filesOf(game, modId)
    const details = readDetails(mod, all, game.id)
    if (!details) throw new NexusError('This mod is not on Nexus Mods any more.')
    if (details.adult && !this.saved.adult) throw new NexusError('This mod is for adults only. You can show those under Settings in the Mods tab.')
    return { ...details, all, learned: readLearned(mod, game.id) }
  }

  details(gameId: string, modId: number): Promise<Found<NexusDetails>> {
    return this.found(async () => {
      const game = await this.gameOf(gameId)
      const { all, learned: _, ...details } = await this.pageOf(game, modId)
      const { description: _1, needs: _2, expansions: _3, files: _4, largeUrl: _5, direct: _6, closed: _7, ...card } = details
      this.remember(gameId, [card])
      await this.keep({ recent: { ...this.saved.recent, [gameId]: [card, ...(this.saved.recent[gameId] ?? []).filter((one) => one.modId !== modId)].slice(0, MOST_RECENT) } }).catch(() => undefined)
      const isSignedIn = this.account === 'free' || this.account === 'premium'
      // Only an extra, so the page shows without it.
      const listed = isSignedIn ? readChanges(await this.withKey(`/v1/games/${game.domain}/mods/${modId}/changelogs.json`, 30).catch(() => undefined)) : []
      const changes = listed.length > 0 ? listed : all.flatMap(({ version, changes: lines }) => (lines.length > 0 ? [{ version, lines }] : [])).slice(0, 40)
      return { ...details, changes }
    })
  }

  // Loading

  /** Members with Premium get the file right away. For everybody else, and without a key, the page of the file opens in the browser. */
  async download(gameId: string, modId: number, fileId: number, updates?: string): Promise<Result> {
    try {
      await this.get(gameId, modId, fileId, updates)
      return { ok: true }
    } catch (error) {
      return fail(error instanceof NexusError ? error.message : `That did not work. ${describeError(error)}`)
    }
  }

  private async get(gameId: string, modId: number, fileId: number | undefined, updates?: string): Promise<void> {
    const key = await this.learn()
    await this.mayAdd(gameId)
    const game = await this.gameOf(gameId)
    const page = await this.pageOf(game, modId)
    const main = page.all.filter(({ category }) => category === 'main')
    if (fileId === undefined && main.length !== 1) throw new NeedsChoice(main.length === 0 ? 'It has no main file. Choose one on its page.' : `It has ${main.length} main files. Choose one on its page.`)
    const file = fileId === undefined ? main[0] : page.all.find((one) => one.fileId === fileId)
    if (!file || page.closed) throw new NexusError('This file is not on Nexus Mods any more.')
    const running = this.add(gameId, game, page, file, updates)
    if (key && (key.premium || page.direct)) this.start(running)
    else await this.toSite(running)
  }

  /** The app has it, or it is in the list of downloads. */
  private isHere({ gameId, modId, fileId, updates }: NexusQueued): boolean {
    const isSame = (one: { modId: number; fileId: number }): boolean => one.modId === modId && (fileId === undefined || one.fileId === fileId)
    return this.options.mods.modsOf(gameId).some(({ nexus }) => nexus && nexus.domain === this.saved.games[gameId]?.domain && isSame(nexus)) || [...this.downloads.values()].some(({ shown }) => shown.gameId === gameId && shown.step !== 'failed' && isSame(shown) && shown.updates === updates)
  }

  private async startQueued({ gameId, modId, fileId, updates }: NexusQueued): Promise<void> {
    if (this.downloads.size >= MOST_DOWNLOADS) throw new Later('There are many downloads in the list. Add or remove some first, and then go on.')
    // What holds for every mod is no problem of this one.
    await this.mayAdd(gameId).catch((error: unknown) => { throw new Later(error instanceof Error ? error.message : 'That did not work.') })
    await this.get(gameId, modId, fileId, updates)
  }

  /** Nothing is loaded for a game that gets no mods, or while somebody plays. */
  private async mayAdd(gameId: string): Promise<void> {
    if (await this.options.gameOpen()) throw new NexusError('A game is open. Close it first.')
    const refusal = await this.options.mods.refusal(gameId)
    if (refusal) throw new NexusError(refusal)
  }

  private add(gameId: string, game: NexusGame, mod: NexusMod & { learned: Learned }, file: ReadFile, updates?: string): Running {
    if (file.unsupported) throw new NexusError('The app can only open .zip, .7z and .rar files. Get this one on its page.')
    if ([...this.downloads.values()].some(({ shown }) => shown.gameId === gameId && shown.fileId === file.fileId && shown.step !== 'failed')) throw new NexusError('This file is in the list of downloads already.')
    for (const [id, { shown }] of this.downloads) if (shown.fileId === file.fileId && shown.step === 'failed') this.downloads.delete(id)
    if (this.downloads.size >= MOST_DOWNLOADS) throw new NexusError('There are many downloads in the list. Add or remove some first.')
    const isMine = updates !== undefined && this.options.mods.modsOf(gameId).some(({ id, nexus }) => id === updates && nexus?.modId === mod.modId)
    if (updates !== undefined && !isMine) throw new NexusError('The mod that this updates is no longer in the app.')
    const id = newId()
    const kind = /\.(?:zip|7z|rar)$/i.exec(file.archive)?.[0].toLowerCase() ?? '.zip'
    const plain = file.archive.replace(/\.\w+$/, '').replace(/[^\w ()-]+/g, '').slice(0, 80).trim() || 'mod'
    const running: Running = {
      game, file, path: join(this.options.folder, id, `${plain}${kind}`), stop: new AbortController(),
      origin: { name: mod.name, nexus: { domain: game.domain, modId: mod.modId, fileId: file.fileId, version: file.version, at: Date.parse(file.at) }, learned: mod.learned },
      shown: { id, gameId, modId: mod.modId, fileId: file.fileId, mod: mod.name, file: file.name, version: file.version, step: 'link', done: 0, ...(file.bytes && { total: file.bytes }), ...(updates && { updates }) }
    }
    this.downloads.set(id, running)
    this.options.onChange()
    return running
  }

  private show(running: Running, patch: Partial<NexusDownload>): void {
    if (this.downloads.get(running.shown.id) !== running) return
    running.shown = { ...running.shown, ...patch }
    this.options.onChange()
    if (patch.step === 'ready' || patch.step === 'failed') void this.queue.advance()
  }

  private async toSite(running: Running): Promise<void> {
    this.show(running, { step: 'site' })
    await this.options.openUri(filePage(running.game, running.shown.modId, running.shown.fileId, this.takesLinks))
  }

  /** Without a key, a link would be of no use. */
  private get takesLinks(): boolean {
    return this.options.links?.state?.on === true && (this.account === 'free' || this.account === 'premium')
  }

  private start(running: Running, link?: NxmLink): void {
    this.show(running, { step: 'link', error: undefined })
    this.line = this.line.then(() => this.load(running, link)).catch(() => undefined)
  }

  private async load(running: Running, link: NxmLink | undefined): Promise<void> {
    const { shown: { id, modId, fileId }, game, file, stop, path } = running
    if (stop.signal.aborted || this.downloads.get(id) !== running) return
    try {
      const proof = link?.key ? `?${new URLSearchParams({ key: link.key, expires: String(link.expires) })}` : ''
      const answer = await this.withKey(`/v1/games/${game.domain}/mods/${modId}/files/${fileId}/download_link.json${proof}`, 0)
      stop.signal.throwIfAborted()
      this.show(running, { step: 'loading' })
      let mark = { at: this.options.now(), done: 0 }
      const { bytes, md5 } = await download({
        fetch: this.options.system.fetch, userAgent: `GameLibrary/${this.options.version}`, urls: addressesIn(answer), to: path, signal: stop.signal, ...(file.bytes && { bytes: file.bytes }),
        onProgress: (done, total) => {
          const now = this.options.now()
          const passed = now - mark.at
          const speed = done >= mark.done && passed >= 1000 ? Math.round(((done - mark.done) * 1000) / passed) : running.shown.speed
          if (passed >= 1000 || done < mark.done) mark = { at: now, done }
          running.shown = { ...running.shown, done, ...(total && { total }), ...(speed !== undefined && { speed }) }
          if (now - this.toldAt < TELL_EVERY_MS) return
          this.toldAt = now
          this.options.onChange()
        }
      })
      this.show(running, { step: 'checking', done: bytes, total: bytes })
      const isVerified = (await this.filesWith(md5).catch(() => [])).some((one) => one.fileId === fileId)
      this.show(running, { step: 'ready', ...(isVerified && { verified: true as const }) })
    } catch (error) {
      if (stop.signal.aborted) return
      const status = error instanceof NexusError ? error.status : undefined
      // The rules of the site: without Premium, somebody has to click there. The app never gets around that.
      if (status === 403 && !link) return void this.show(running, { step: 'site' })
      const words = link && (status === 400 || status === 403 || status === 410) ? 'The link from the site is no longer good, or it is for another account. Click the button on the site again.' : status === 403 ? 'Nexus Mods does not give out this file now.' : error instanceof NexusError ? error.message : `The download did not work. ${describeError(error)}`
      this.show(running, { step: 'failed', error: words })
    }
  }

  private async filesWith(md5: string): Promise<{ fileId: number; modId: number; gameId: number }[]> {
    const { fileHash } = await this.api.query(HASH, { md5 }, 60)
    return asArray(fileHash).flatMap((one) => {
      const { modFileId, gameId, modFile } = asObject(one)
      const [fileId, modId, game] = [Number(modFileId), Number(asObject(modFile).modId), Number(gameId)]
      return isNumber(fileId) && isNumber(modId) && isNumber(game) ? [{ fileId, modId, gameId: game }] : []
    })
  }

  /** Tries one again that failed, or opens the page of the file again. */
  async again(id: string): Promise<Result> {
    const running = this.downloads.get(id)
    if (!running) return fail('This download is no longer in the list.')
    if (running.shown.step !== 'failed' && running.shown.step !== 'site') return { ok: true }
    try {
      await this.mayAdd(running.shown.gameId)
      if (this.account === 'premium') this.start(running)
      else await this.toSite(running)
      return { ok: true }
    } catch (error) {
      return fail(error instanceof NexusError ? error.message : `Windows could not open the page. ${describeError(error)}`)
    }
  }

  /** Hands a file over to the preview. `choose`: the user got it in the browser and says where it is. */
  async pick(id: string, choose: boolean): Promise<ModPickResult> {
    const running = this.downloads.get(id)
    if (!running) return fail('This download is no longer in the list.')
    const { shown: { gameId, step, updates }, origin, path, file } = running
    if (!choose && step !== 'ready') return fail('This file is not here yet.')
    const chosen = choose ? await this.options.chooseArchive() : path
    if (!chosen) return { ok: true }
    if (choose && file.bytes !== undefined && (await stat(chosen).then(({ size }) => size, () => undefined)) !== file.bytes) return fail(`This is not the file “${file.archive || file.name}”, because its size is not the same.`)
    return this.options.mods.pickFile(gameId, chosen, origin, updates)
  }

  /** Something was added. A download that became a mod is not needed any more. */
  async added(): Promise<void> {
    for (const [id, { shown, origin }] of this.downloads) {
      const isThere = this.options.mods.modsOf(shown.gameId).some(({ nexus }) => nexus?.fileId === origin.nexus.fileId && nexus.domain === origin.nexus.domain)
      if (isThere) await this.drop(id)
    }
    this.options.onChange()
  }

  private async drop(id: string): Promise<void> {
    const running = this.downloads.get(id)
    this.downloads.delete(id)
    running?.stop.abort()
    await rm(join(this.options.folder, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)
    void this.queue.advance()
  }

  // Links from the browser

  /** Takes a link that Windows started the app with. One that was asked for in the app goes on by itself. For any other, the user has to say yes. */
  async receive(raw: string): Promise<void> {
    if (!this.options.links?.state?.on || this.closed) return
    const link = parseNxm(raw)
    this.note = undefined
    try {
      if (!link) throw new NexusError('The app could not use the link from the browser. It takes links to single files of mods from Nexus Mods.')
      if (link.expires !== undefined && link.expires * 1000 < this.options.now()) throw new NexusError('The link from the browser is too old. Click the button on the site again.')
      const waiting = [...this.downloads.values()].find(({ shown, game }) => game.domain === link.domain && shown.modId === link.modId && shown.fileId === link.fileId)
      if (waiting) {
        if (waiting.shown.step === 'site' || waiting.shown.step === 'failed') this.start(waiting, link)
        return
      }
      if (!(await this.learn())) throw new NexusError(this.account === 'expired' ? REJECTED : NO_KEY)
      const game = readGame((await this.api.query(GAME, { domain: link.domain }, 24 * 60)).game)
      if (!game) throw new NexusError('The link from the browser is for a game that Nexus Mods does not know.')
      const page = await this.pageOf(game, link.modId)
      const file = page.all.find(({ fileId }) => fileId === link.fileId)
      if (!file) throw new NexusError('The link from the browser is for a file that is not there.')
      const gameIds = this.options.games().filter(({ id, title, installed }) => installed && (this.saved.games[id] ? this.saved.games[id].domain === game.domain : titleKey(title) === titleKey(game.name))).map(({ id }) => id)
      if (gameIds.length === 0) throw new NexusError(`The file from the browser is for ${game.name}, and no installed game here is that one. Open the game in the Mods tab, and choose under Nexus Mods which game it is.`)
      this.offer = { id: newId(), mod: page.name, file: file.name, game: game.name, gameIds, link, game_: game, mod_: page, file_: file }
    } catch (error) {
      this.note = error instanceof NexusError ? error.message : 'The link from the browser did not work.'
    } finally {
      this.options.onChange()
    }
  }

  private async takeOffer(id: string, gameId: string | undefined): Promise<Result> {
    const { offer } = this
    this.note = undefined
    if (offer?.id !== id) return { ok: true }
    this.offer = undefined
    if (gameId === undefined || !offer.gameIds.includes(gameId)) return { ok: true }
    await this.mayAdd(gameId)
    this.start(this.add(gameId, offer.game_, offer.mod_, offer.file_), offer.link)
    return { ok: true }
  }

  // Newer versions

  /** Asks for the files of each mod that has a page. Without `now`, only as often as the user wants. */
  async checkUpdates(gameId: string, now: boolean): Promise<ModAnswer> {
    const known = this.saved.checked[gameId]
    const age = this.options.now() - (known?.at ?? 0)
    const { every } = this.saved
    if (!now && (every === 'never' || (known && age >= 0 && age < (every === 'week' ? 7 : 1) * DAY_MS))) return { ok: true }
    const mods = this.options.mods.modsOf(gameId).flatMap(({ id, nexus }) => (nexus ? [{ id, nexus }] : []))
    if (mods.length === 0 || (!now && (await this.options.gameOpen().catch(() => false)))) return { ok: true }
    const found: SavedNexus['checked'][string]['found'] = {}
    try {
      for (const { id, nexus } of mods) {
        const game = readGame((await this.api.query(GAME, { domain: nexus.domain }, 24 * 60)).game)
        const newer = game && newerFile(await this.filesOf(game, nexus.modId, now ? 1 : 60), nexus.fileId)
        if (newer) found[id] = { ...newer, from: nexus.fileId }
      }
      // Only an extra.
      await this.learnAbout(gameId, mods).catch(() => undefined)
    } catch (error) {
      return now ? fail(error instanceof NexusError ? error.message : 'That did not work. Try again.') : { ok: true }
    }
    await this.keep({ checked: { ...this.saved.checked, [gameId]: { at: this.options.now(), found } } })
    this.options.onChange()
    const { updates } = this.state
    const count = mods.filter(({ id }) => updates[id]).length
    return { ok: true, ...(now && { note: count === 0 ? 'Your mods from Nexus Mods are up to date.' : `${count === 1 ? '1 mod has' : `${count} mods have`} a newer version.` }) }
  }

  /** Categories, needed mods and versions of the game, for many mods with one question. */
  private async learnAbout(gameId: string, mods: { id: string; nexus: { domain: string; modId: number } }[]): Promise<void> {
    const known = new Map<string, Learned>()
    for (let at = 0; at < mods.length; at += MOST_AT_ONCE) {
      const some = mods.slice(at, at + MOST_AT_ONCE)
      const { legacyModsByDomain } = await this.api.query(LEARN, { ids: some.map(({ nexus }) => ({ gameDomain: nexus.domain, modId: nexus.modId })) }, 60)
      const pages = new Map(asArray(asObject(legacyModsByDomain).nodes).map((one) => [Number(asObject(one).modId), one]))
      for (const { id, nexus } of some) {
        const game = pages.has(nexus.modId) ? readGame((await this.api.query(GAME, { domain: nexus.domain }, 24 * 60)).game) : undefined
        if (game) known.set(id, readLearned(pages.get(nexus.modId), game.id))
      }
    }
    await this.options.mods.learn(gameId, known)
  }

  /** Looks for the page of a mod that came from somewhere else: by its checksum, by the number in the name of its file, or by its name. */
  origins(gameId: string, id: string): Promise<Found<NexusOrigin[]>> {
    return this.found(async () => {
      const mod = this.options.mods.modsOf(gameId).find((one) => one.id === id)
      if (!mod) throw new NexusError('This list is not up to date. Try again.')
      const game = await this.gameOf(gameId)
      const origin = async (modId: number, fileId?: number): Promise<NexusOrigin[]> => {
        const page = await this.pageOf(game, modId).catch(() => undefined)
        if (!page) return []
        const mine = fileId ?? page.all.find(({ archive }) => archive.toLowerCase() === mod.file.toLowerCase())?.fileId
        return [{ modId, mod: page.name, files: page.files, sure: mine !== undefined, ...(mine && { fileId: mine }) }]
      }
      const same = mod.md5 ? (await this.filesWith(mod.md5)).filter((one) => one.gameId === game.id) : []
      if (same[0]) return origin(same[0].modId, same[0].fileId)
      const number = Number(/-(\d{1,8})-(?:[\w.]+-)*\d{9,10}(?:\D|$)/.exec(mod.file)?.[1])
      const byNumber = isNumber(number) ? await origin(number) : []
      if (byNumber.length > 0) return byNumber
      const result = await this.findMods(gameId, { ...NO_FILTERS, from: 'all', sort: 'likes', search: mod.name.slice(0, 60), page: 0 })
      if (!result.ok) throw new NexusError(result.error)
      return result.data.mods.slice(0, 8).map(({ modId, name }) => ({ modId, mod: name, files: [] as NexusFile[], sure: false }))
    })
  }

  // Everything else

  async change(change: NexusChange): Promise<ModAnswer> {
    try {
      switch (change.do) {
        case 'adult':
          await this.keep({ adult: change.on })
          break
        case 'links':
          if (!this.options.links) return fail('This copy of the app cannot take links.')
          await this.options.links.set(change.on)
          break
        case 'game': {
          const { [change.gameId]: _, ...games } = this.saved.games
          await this.keep({ games: change.game ? { ...games, [change.gameId]: { ...change.game, chosen: true } } : games })
          break
        }
        case 'every':
          await this.keep({ every: change.every })
          break
        case 'save': {
          const { gameId, modId, on } = change
          const rest = (this.saved.later[gameId] ?? []).filter((one) => one.modId !== modId)
          const mod = this.shown.get(`${gameId} ${modId}`) ?? this.saved.recent[gameId]?.find((one) => one.modId === modId)
          if (on && !mod) return fail('Open the page of this mod first.')
          if (on && rest.length >= MOST_LATER) return fail(`You can save up to ${MOST_LATER} mods for a game.`)
          await this.keep({ later: { ...this.saved.later, [gameId]: on ? [mod!, ...rest] : rest } })
          break
        }
        case 'forgetRecent':
          await this.keep({ recent: { ...this.saved.recent, [change.gameId]: [] } })
          break
        case 'queue': {
          await this.mayAdd(change.gameId)
          await this.gameOf(change.gameId)
          const count = this.queue.add(change.gameId, change.items)
          void this.queue.advance()
          return { ok: true, note: count === 0 ? 'These are here already.' : `${count === 1 ? '1 mod is' : `${count} mods are`} in the list. The app gets them one after another.` }
        }
        case 'unqueue':
          this.queue.remove(change.gameId, change.id)
          break
        case 'goOn':
          this.queue.retry(change.id)
          void this.queue.advance()
          break
        case 'cancel':
          await this.drop(change.id)
          break
        case 'offer':
          return await this.takeOffer(change.id, change.gameId)
        case 'link':
          return await this.linkMod(change.gameId, change.mod, change.to)
      }
      return { ok: true }
    } catch (error) {
      return fail(error instanceof NexusError ? error.message : `That did not work. ${describeError(error)}`)
    } finally {
      this.options.onChange()
    }
  }

  private async linkMod(gameId: string, id: string, to: { modId: number; fileId: number } | undefined): Promise<ModAnswer> {
    if (!to) return this.options.mods.link(gameId, id, undefined)
    const game = await this.gameOf(gameId)
    const file = (await this.filesOf(game, to.modId)).find(({ fileId }) => fileId === to.fileId)
    if (!file) return fail('This file is not on Nexus Mods any more.')
    const done = await this.options.mods.link(gameId, id, { domain: game.domain, modId: to.modId, fileId: file.fileId, version: file.version, at: Date.parse(file.at) })
    return done.ok ? this.checkUpdates(gameId, true) : done
  }

  async openLink(link: NexusLink): Promise<Result> {
    try {
      const { openUri } = this.options
      switch (link.to) {
        case 'keys':
          await openUri(`${SITE}/settings/api-keys`)
          break
        case 'account':
          await openUri(`${SITE}/premium`)
          break
        case 'home':
          await openUri(SITE)
          break
        case 'defaults':
          await openUri('ms-settings:defaultapps')
          break
        case 'game':
          await openUri(`${SITE}/${(await this.gameOf(link.gameId)).domain}`)
          break
        case 'mod':
          await openUri(`${SITE}/${(await this.gameOf(link.gameId)).domain}/mods/${link.modId}`)
          break
        case 'collection':
          await openUri(`${SITE}/games/${(await this.gameOf(link.gameId)).domain}/collections/${link.slug}`)
          break
        case 'file':
          await openUri(filePage(await this.gameOf(link.gameId), link.modId, link.fileId, false))
      }
      return { ok: true }
    } catch (error) {
      return fail(error instanceof NexusError ? error.message : `Windows could not open the page. ${describeError(error)}`)
    }
  }

  private async keep(patch: Partial<SavedNexus>): Promise<void> {
    this.saved = { ...this.saved, ...patch }
    await this.options.saved.save(this.saved)
  }
}

const isRejected = (error: unknown): boolean => error instanceof NexusError && error.status === 401
/** `toApp`: the page then offers the link for a mod manager in place of the file. */
const filePage = ({ domain }: NexusGame, modId: number, fileId: number, toApp: boolean): string => `${SITE}/${domain}/mods/${modId}?tab=files&file_id=${fileId}${toApp ? '&nmm=1' : ''}`
