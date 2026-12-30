import type { Game } from '../shared/types'
import { findGameFiles } from './hdr/game-files'
import type { Process } from './hdr/helper'
import { createProcessSource, plain, shortName } from './hdr/processes'
import { openSteamApp, realSystem } from './providers/system'

type InstalledGame = Pick<Game, 'id' | 'store' | 'installed' | 'installPath' | 'launch'>

export interface RunningOptions {
  games(): InstalledGame[]
  onChange(): void
  /** `names` is quick but shortens long names. `list` has full names. */
  programs?: { names(): Promise<Process[]>; list(): Promise<Process[]> }
  /** Steam's number of the open game, or 0. */
  steamApp?(): Promise<number>
  findPrograms?(game: InstalledGame): Promise<string[]>
  /** Games that this app started in an emulator. Their programs count for nothing else. */
  emulated?: { openGames(list: Process[], asked: number): string[]; gameOf(pid: number): string | undefined }
}

const LOOK_EVERY_MS = 5_000

/** Names that say nothing about the game. Other software uses them too. */
const COMMON_NAMES = /^(launcher|game|games|start|run|main|app|client|server|helper|config|configuration|settings|editor|test|tool|play|steamwebhelper|epicwebhelper|ea\w*|ubisoft\w*|upc)\.exe$/i

/**
 * Finds the games that are open, whoever started them. Uses Steam's own answer and the names of running programs, never PowerShell.
 * Windows gives names without folders here, so a name that two games share counts for neither.
 */
export class RunningGames {
  ids: string[] = []
  private readonly programs: NonNullable<RunningOptions['programs']>
  private readonly steamApp: () => Promise<number>
  private readonly findPrograms: NonNullable<RunningOptions['findPrograms']>
  /** The programs in each install folder. Reading the folders takes a while. */
  private readonly found = new Map<string, string[]>()
  /** What each running program with a familiar short name turned out to be. */
  private recognised = new Map<string, string | undefined>()
  private timer?: NodeJS.Timeout
  /** Changes with every start and stop, so that an old round ends itself. */
  private round = 0
  private watching = false

  constructor(private readonly options: RunningOptions) {
    this.programs = options.programs ?? createProcessSource()
    this.steamApp = options.steamApp ?? (() => openSteamApp(realSystem.run))
    this.findPrograms = options.findPrograms ?? (async (game) => (await findGameFiles(game)).programs)
  }

  /** Looks only while somebody can see the answer. */
  watch(on: boolean): void {
    if (on === this.watching) return
    this.watching = on
    this.round++
    clearTimeout(this.timer)
    if (on) void this.go(this.round)
  }

  /** Looks now, without waiting for the next round. */
  async check(): Promise<string[]> {
    const ids = await this.look().catch(() => this.ids)
    this.learn(ids)
    return ids
  }

  private learn(ids: string[]): void {
    if (ids.join() === this.ids.join()) return
    this.ids = ids
    this.options.onChange()
  }

  private async go(round: number): Promise<void> {
    // No answer says nothing about the games, so keep what was known.
    const ids = await this.look().catch(() => this.ids)
    if (round !== this.round) return
    this.learn(ids)
    this.timer = setTimeout(() => void this.go(round), LOOK_EVERY_MS)
    this.timer.unref?.()
  }

  private async look(): Promise<string[]> {
    const installed = this.options.games().filter((game) => game.installed)
    const { emulated } = this.options
    const asked = Date.now()
    const [owners, steamApp, names] = await Promise.all([this.owners(installed), this.steamApp(), this.programs.names()])
    const familiar = new Set([...owners.keys()].map(shortName))
    const candidates = names.filter(({ name, pid }) => familiar.has(shortName(name)) && emulated?.gameOf(pid) === undefined)
    const key = ({ pid, name }: Process): string => `${pid} ${shortName(name)}`

    if (candidates.some((one) => !this.recognised.has(key(one)))) {
      const full = new Map((await this.programs.list()).map((one) => [key(one), owners.get(plain(one.name))]))
      this.recognised = new Map(candidates.map((one) => [key(one), full.get(key(one))]))
    }
    const open = new Set(candidates.map((one) => this.recognised.get(key(one))))
    open.add(`steam:${steamApp}`)
    for (const id of emulated?.openGames(names, asked) ?? []) open.add(id)
    return installed.map(({ id }) => id).filter((id) => open.has(id))
  }

  /** Which game each program belongs to. */
  private async owners(installed: InstalledGame[]): Promise<Map<string, string>> {
    const owners = new Map<string, string>()
    const shared = new Set<string>()
    let news = false
    for (const game of installed) {
      const place = `${game.id} ${game.installPath}`
      let programs = this.found.get(place)
      if (!programs) {
        // One folder at a time, to leave the disk to the game.
        programs = (await this.findPrograms(game).catch(() => [])).filter((name) => !COMMON_NAMES.test(name)).map(plain)
        this.found.set(place, programs)
        news = true
      }
      for (const name of new Set(programs)) {
        if (owners.has(name)) shared.add(name)
        owners.set(name, game.id)
      }
    }
    for (const name of shared) owners.delete(name)
    if (news) this.recognised.clear()
    return owners
  }
}
