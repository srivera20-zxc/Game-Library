import { createHash, randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { win32 } from 'node:path'
import type { AddResult, Game, PickedGame, PickResult, Result, SearchResult } from '../../shared/types'
import { describeError } from '../errors'
import { measureFolder } from '../providers/folder-size'
import { gameFolder, isLocalProgram, isShared } from './folder'
import { SteamSearch } from './steam-search'
import { findClues } from './titles'

/** Saved as it is. Whether the program is still there is looked up again each time. */
export type AddedGame = Omit<Game, 'installed'> & { store: 'other'; launch: { exe: string; steamAppId?: string } }

export interface AddedOptions {
  /** Fits JsonFile<AddedGame[]>. */
  file: { load(): Promise<AddedGame[]>; save(games: AddedGame[]): Promise<void> }
  /** Asks the user for a program. undefined when they changed their mind. The interface never gives a path itself. */
  choose(): Promise<string | undefined>
  search?: SteamSearch
  now?(): Date
}

const GONE = { ok: false, error: 'This game is no longer in your library.' } as const
const NO_ANSWER = 'Steam did not answer, so its cover and details are missing. Try again, or choose None of these.'
const UNUSABLE = 'Choose a program that ends in .exe, on a drive of this PC.'

/** Games that the user added from a program on this PC. No store knows about them. */
export class AddedGames {
  onChange?: () => void
  private readonly search: SteamSearch
  /** Programs whose file is there. */
  private present = new Set<string>()
  /** The last program the user chose, until it is added. */
  private picked?: { token: string; exe: string }

  private constructor(
    private readonly options: AddedOptions,
    private added: AddedGame[]
  ) {
    this.search = options.search ?? new SteamSearch()
  }

  static async open(options: AddedOptions): Promise<AddedGames> {
    const games = new AddedGames(options, await options.file.load())
    await games.refresh()
    return games
  }

  get games(): Game[] {
    return this.added.map((game) => ({ ...game, installed: this.present.has(game.launch.exe) }))
  }

  /** Looks again whether the programs are there. A drive can be unplugged. */
  async refresh(): Promise<void> {
    const found = await Promise.all(this.added.map(async ({ launch: { exe } }) => ((await isFile(exe)) ? [exe] : [])))
    const present = new Set(found.flat())
    const changed = present.size !== this.present.size || [...present].some((exe) => !this.present.has(exe))
    this.present = present
    if (changed) this.onChange?.()
  }

  /** Asks for a program and works out which game it is. `others`: to notice one that a store has already. */
  async pick(others: Game[]): Promise<PickResult> {
    const exe = await this.options.choose()
    if (exe === undefined) return { ok: true }
    if (!isLocalProgram(exe)) return { ok: false, error: UNUSABLE }
    const same = this.added.find((game) => samePath(game.launch.exe, exe))
    if (same) return { ok: false, error: `${same.title} is already in your library.` }

    const clues = await findClues(exe)
    const answer = await this.search.identify(clues).catch(() => undefined)
    const token = randomUUID()
    this.picked = { token, exe }
    const already = others.find(({ store, installPath }) => store !== 'other' && installPath && exe.toLowerCase().startsWith(`${win32.normalize(installPath).toLowerCase().replace(/\\+$/, '')}\\`))
    const picked: PickedGame = {
      token,
      file: win32.basename(exe),
      folder: win32.dirname(exe),
      title: (answer?.sure && answer.options[0]?.title) || clues.titles[0]!,
      options: answer?.options ?? [],
      sure: answer?.sure ?? false,
      ...(already && { already: already.id }),
      ...(!answer && { offline: true })
    }
    return { ok: true, picked }
  }

  async find(title: string): Promise<SearchResult> {
    try {
      return { ok: true, options: await this.search.find(title) }
    } catch {
      return { ok: false, error: 'Steam did not answer. Try again.' }
    }
  }

  async add(token: string, title: string, appId?: string): Promise<AddResult> {
    const picked = this.picked
    if (picked?.token !== token) return { ok: false, error: 'Choose the program again.' }
    const { exe } = picked
    const details = appId ? await this.search.details(appId).catch(() => undefined) : {}
    if (!details) return { ok: false, error: NO_ANSWER }
    if (this.added.some((game) => samePath(game.launch.exe, exe))) return { ok: false, error: 'This program is already in your library.' }
    // From the path, so that the same program finds its favourites and hours again after it was removed.
    const usual = createHash('sha256').update(exe.toLowerCase()).digest('hex').slice(0, 16)
    const storeGameId = this.added.some((game) => game.storeGameId === usual) ? randomUUID() : usual
    const game: AddedGame = {
      ...details,
      id: `other:${storeGameId}`,
      store: 'other',
      storeGameId,
      title,
      access: 'local',
      kind: 'game',
      addedAt: (this.options.now?.() ?? new Date()).toISOString(),
      installPath: gameFolder(exe),
      launch: { exe, ...(appId && { steamAppId: appId }) }
    }
    this.present.add(exe)
    const saved = await this.change([...this.added, game])
    if (!saved.ok) return saved
    this.picked = undefined
    void this.measure(game.id)
    return { ok: true, id: game.id }
  }

  /** `appId`: undefined takes away what came from Steam. */
  async edit(id: string, title: string, appId?: string): Promise<Result> {
    const game = this.added.find((one) => one.id === id)
    if (!game) return GONE
    let details = appId ? await this.search.details(appId).catch(() => undefined) : {}
    if (!details && appId === game.launch.steamAppId) details = game
    if (!details) return { ok: false, error: NO_ANSWER }
    const { coverUrl, heroUrl, description, genres, modes, vr, indie, released, companies } = details
    return this.replace(id, { title, coverUrl, heroUrl, description, genres, modes, vr, indie, released, companies, launch: { exe: game.launch.exe, ...(appId && { steamAppId: appId }) } })
  }

  /** For games that were added before 0.10.1, which kept no date. */
  async learnDates(): Promise<void> {
    const without = this.added.flatMap(({ released, launch: { steamAppId } }) => (steamAppId && !released ? [steamAppId] : []))
    if (without.length === 0) return
    const dates = await this.search.dates(without)
    if (dates.size > 0) await this.change(this.added.map((game) => ({ ...game, released: game.released ?? dates.get(game.launch.steamAppId ?? '') })))
  }

  /** For a game that was moved. It keeps everything else. */
  async locate(id: string): Promise<Result> {
    if (!this.added.some((one) => one.id === id)) return GONE
    const exe = await this.options.choose()
    if (exe === undefined) return { ok: true }
    if (!isLocalProgram(exe)) return { ok: false, error: UNUSABLE }
    const other = this.added.find((one) => one.id !== id && samePath(one.launch.exe, exe))
    if (other) return { ok: false, error: `That program is ${other.title}, which is already in your library.` }
    const game = this.added.find((one) => one.id === id)
    if (!game) return GONE
    this.present.add(exe)
    const saved = await this.replace(id, { installPath: gameFolder(exe), sizeBytes: undefined, launch: { ...game.launch, exe } })
    void this.measure(id)
    return saved
  }

  remove(id: string): Promise<Result> {
    return this.change(this.added.filter((game) => game.id !== id))
  }

  /** In the background, once. Folders that other programs share say nothing about this one. */
  private async measure(id: string): Promise<void> {
    const folder = this.added.find((game) => game.id === id)?.installPath
    if (!folder || isShared(folder)) return
    const size = await measureFolder(folder, () => new Promise((resolve) => setTimeout(resolve, 5))).catch(() => undefined)
    const current = this.added.find((game) => game.id === id)
    if (size && current?.installPath === folder) await this.replace(id, { sizeBytes: size.bytes })
  }

  private replace(id: string, patch: Partial<AddedGame>): Promise<Result> {
    return this.change(this.added.map((game) => (game.id === id ? { ...game, ...patch } : game)))
  }

  private async change(next: AddedGame[]): Promise<Result> {
    this.added = next
    this.onChange?.()
    try {
      await this.options.file.save(next)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `Could not save this change. ${describeError(error)}` }
    }
  }
}

const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const isFile = (path: string): Promise<boolean> => stat(path).then((info) => info.isFile(), () => false)
