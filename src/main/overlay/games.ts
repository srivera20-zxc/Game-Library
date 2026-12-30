/** Which games RivaTuner draws the overlay in, which of them may not show it, and what was done about that. */
import { win32 } from 'node:path'
import { isProgram, type FixedGame, type GameAnswer, type OverlayGame, type OverlayState, type OverlayWarning } from '../../shared/overlay'
import type { Game, Result } from '../../shared/types'
import { isShared } from '../added/folder'
import { describeError } from '../errors'
import type { FrontWindow, News, ProfileAnswer, ProfileQuestion } from './sources'

/** They fill the screen or draw all the time, and are never the game. */
export const NOT_GAMES = /^(dwm|explorer|chrome|msedge|msedgewebview2|firefox|opera|brave|vivaldi|wallpaper(32|64)|vlc|obs(32|64)|searchhost|startmenuexperiencehost|shellexperiencehost|applicationframehost|lockapp|claude|discord|steamwebhelper|game library|electron)(\.exe)?$/i

/** RivaTuner waits up to 15 seconds before it goes into a program that has just opened. */
export const UNSEEN_AFTER_MS = 20_000
/** A game can start with one and go on with another. */
const SURE_MS = 3000

/** RivaTuner's numbers for what a program draws with (APPFLAG_ in its header). */
const APIS: Record<number, string> = { 1: 'OpenGL', 2: 'DirectDraw', 3: 'DirectX 8', 4: 'DirectX 9', 5: 'DirectX 9', 6: 'DirectX 10', 7: 'DirectX 11', 8: 'DirectX 12', 9: 'DirectX 12', 10: 'Vulkan' }
/** Some DirectX 11 games also answer to this one. RivaTuner then takes them for it, and draws where nobody can see it. */
const DIRECTX_10 = 6
const BITS_64 = 0x10000

/** What the app remembers about one game. Only games that RivaTuner took for DirectX 10 have one. */
export interface GameRecord {
  program: string
  title: string
  gameId?: string
  /** The user sees the overlay, so all is well. */
  seen?: true
  /** The user has been told, or will be. That happens once. */
  told?: true
  /** What the message in the app has to say, until the user has answered it. */
  warn?: OverlayWarning['state']
  /** `was`: what the helper needs to undo it. `pid`: the game that was open then, which still has to be restarted. */
  fix?: { was: string; pid?: number; state: FixedGame['state'] }
}
/** By the name of the program, in small letters. */
export type GameRecords = Record<string, GameRecord>

export function parseGameRecords(raw: unknown): GameRecords | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  return Object.fromEntries(Object.entries(raw as Record<string, Partial<GameRecord> | null>).flatMap(([key, record]) => {
    const { program, title, gameId, seen, told, warn, fix } = record ?? {}
    if (!isProgram(program) || program.toLowerCase() !== key || typeof title !== 'string') return []
    const good = fix && typeof fix.was === 'string' && ['restart', 'works', 'still', 'lost'].includes(fix.state)
    return [[key, {
      program, title, ...(typeof gameId === 'string' && { gameId }), ...(seen === true && { seen }), ...(told === true && { told }), ...((warn === 'doubtful' || warn === 'lost') && { warn }),
      ...(good && { fix: { was: fix.was, state: fix.state, ...(Number.isInteger(fix.pid) && { pid: fix.pid }) } })
    } satisfies GameRecord]]
  }))
}

type LibraryGame = Pick<Game, 'id' | 'title' | 'installed' | 'installPath' | 'launch'>
const plain = (path: string): string => win32.normalize(path).toLowerCase()

/** The game in the library that this program belongs to. */
export function gameOf(games: readonly (LibraryGame & { store?: string })[], path: string): LibraryGame | undefined {
  const file = plain(path)
  const isIn = (folder: string): boolean => !isShared(folder) && file.startsWith(`${plain(folder).replace(/\\+$/, '')}\\`)
  return games.find(({ launch }) => launch?.exe && plain(launch.exe) === file)
    // The folder with games of an emulator can hold other programs too.
    ?? games.filter(({ store, installed, installPath }) => installed && store !== 'emulator' && installPath && isIn(installPath)).sort((a, b) => b.installPath!.length - a.installPath!.length)[0]
}

/** One program that RivaTuner is in, or that is not yet or never. */
interface App {
  pid: number
  program: string
  game?: LibraryGame
  /** RivaTuner's number. 0: it is not drawing there. */
  api: number
  is64: boolean
  /** Since when RivaTuner counts its frames, without a break. */
  drawsSince?: number
  /** RivaTuner took it for DirectX 10 for long enough. */
  doubtful?: true
}

/** What the overlay knows at the moment. */
export interface Scene {
  front?: FrontWindow
  /** The game whose numbers show. */
  target?: number
  /** RivaTuner has a line to draw. It draws the same one in every game. */
  drawing: boolean
  /** RivaTuner counted frames of this program just now. */
  draws(pid: number): boolean
  startedAt(pid: number): number | undefined
}

export interface OverlayGamesOptions {
  file: { load(): Promise<GameRecords>; save(records: GameRecords): Promise<void> }
  gameOf(path: string, pid: number): LibraryGame | undefined
  /** Changes RivaTuner's settings for one game, after Windows has asked the user. */
  profile(question: ProfileQuestion): Promise<ProfileAnswer>
  openFolder(path: string): Promise<void>
  onChange(): void
  now?(): number
}

type Shown = Pick<OverlayState, 'riva' | 'games' | 'fixed' | 'warning'>

export class OverlayGames {
  private apps: App[] = []
  private riva?: OverlayState['riva']
  private rows: OverlayGame[] = []
  /** The last game that filled the screen, and since when. RivaTuner may not be in it. */
  private played?: { pid: number; at: number }
  private asking = false
  private readonly now: () => number

  private constructor(private readonly options: OverlayGamesOptions, private records: GameRecords) {
    this.now = options.now ?? Date.now
  }

  static async open(options: OverlayGamesOptions): Promise<OverlayGames> {
    return new OverlayGames(options, await options.file.load())
  }

  get state(): Shown {
    const all = Object.values(this.records)
    const name = ({ program, title, gameId }: GameRecord) => ({ program, title, ...(gameId && { gameId }) })
    const fixed = all.flatMap((record): FixedGame[] => (record.fix ? [{ ...name(record), state: record.fix.state }] : []))
    const told = all.find(({ warn }) => warn)
    return {
      ...(this.riva && { riva: this.riva }), ...(this.rows.length > 0 && { games: this.rows }), ...(fixed.length > 0 && { fixed }),
      ...(told && { warning: { ...name(told), state: told.warn! } })
    }
  }

  /** The overlay went off or on, and nothing is known about the programs. */
  forget(): void {
    this.apps = []
    this.rows = []
    this.riva = this.played = undefined
  }

  hear({ open, apps }: Extract<News, { kind: 'apps' }>): void {
    this.riva = open ? 'open' : 'closed'
    this.apps = apps.flatMap(({ pid, path, flags }): App[] => {
      const program = win32.basename(path)
      if (!isProgram(program) || NOT_GAMES.test(program)) return []
      const api = (flags ?? 0) & 0xffff
      const old = this.apps.find((app) => app.pid === pid && app.program === program)
      return [{ pid, program, game: old?.game ?? this.options.gameOf(path, pid), api, is64: ((flags ?? 0) & BITS_64) !== 0, ...(old?.api === api && { drawsSince: old.drawsSince, doubtful: old.doubtful }) }]
    })
  }

  /** Call twice a second while the overlay is on. */
  look(scene: Scene): void {
    const now = this.now()
    const { front } = scene
    // The list has only what can be a game.
    if (front?.full && front.pid !== this.played?.pid && this.apps.some(({ pid }) => pid === front.pid)) this.played = { pid: front.pid, at: now }
    const rows = new Map<string, OverlayGame>()
    for (const app of this.apps) {
      app.drawsSince = scene.draws(app.pid) ? (app.drawsSince ?? now) : undefined
      const sure = app.drawsSince !== undefined && now - app.drawsSince >= SURE_MS
      if (sure && app.api === DIRECTX_10) app.doubtful = true
      this.learn(app, sure, scene)
      const state = this.judge(app, scene, now)
      const key = app.program.toLowerCase()
      const playing = app.pid === scene.target
      // One game can be more than one program with the same name.
      if (!state || (rows.has(key) && !playing)) continue
      rows.set(key, {
        program: app.program, title: app.game?.title ?? app.program, ...(app.game && { gameId: app.game.id }), ...(playing && { playing: true as const }),
        ...(APIS[app.api] && { api: APIS[app.api] }), state, ...(this.records[key]?.fix?.state === 'works' && { fixed: true as const })
      })
    }
    this.rows = [...rows.values()].sort((a, b) => Number(b.playing ?? false) - Number(a.playing ?? false))
  }

  /** What the user chose for a game. The page gives only its name. */
  async answer(program: string, answer: GameAnswer): Promise<Result> {
    const key = program.toLowerCase()
    const record = this.records[key]
    if (answer === 'folder') return this.openFolder()
    if (answer === 'told' || answer === 'seen') {
      if (record) this.save(key, { ...record, warn: undefined, ...(answer === 'seen' && { seen: true }) })
      return { ok: true }
    }
    if (!record || (answer === 'undo' && !record.fix)) return { ok: false, error: 'There is nothing to change for this game.' }
    // Windows shows one question at a time.
    if (this.asking) return { ok: false, error: 'Windows is still asking about the last change.' }
    this.asking = true
    try {
      return answer === 'fix' ? await this.fix(key, record) : await this.undo(key, record, record.fix!.was)
    } finally {
      this.asking = false
    }
  }

  private async fix(key: string, record: GameRecord): Promise<Result> {
    const answer = await this.options.profile({ change: 'fix', program: record.program })
    if (answer.kind !== 'done' && answer.kind !== 'same') return failure(answer)
    // Already there without our note, it was written by hand. Then only our lines are taken out again.
    const was = answer.kind === 'done' ? answer.was : (record.fix?.was ?? 'new')
    const pid = this.apps.find((app) => app.program.toLowerCase() === key)?.pid
    this.save(key, { ...record, seen: undefined, warn: undefined, told: true, fix: { was, state: 'restart', ...(pid !== undefined && { pid }) } })
    return { ok: true, note: `${pid === undefined ? 'Start' : 'Restart'} ${record.title} to see the overlay.` }
  }

  private async undo(key: string, record: GameRecord, was: string): Promise<Result> {
    const answer = await this.options.profile({ change: 'undo', program: record.program, was })
    if (answer.kind !== 'done' && answer.kind !== 'gone') return failure(answer)
    // Without DirectX 10 this game had no overlay at all, so it was a real one, and shows it.
    this.save(key, { ...record, fix: undefined, warn: undefined, ...(record.fix?.state === 'lost' && { seen: true }) })
    return { ok: true, note: `RivaTuner’s settings for ${record.title} are as they were. That counts from its next start.` }
  }

  private async openFolder(): Promise<Result> {
    const answer = await this.options.profile({ change: 'folder' })
    if (answer.kind !== 'folder') return failure(answer)
    await this.options.openFolder(answer.path)
    return { ok: true }
  }

  /** Remembers what a game shows about itself. */
  private learn(app: App, sure: boolean, { target }: Scene): void {
    const key = app.program.toLowerCase()
    const record = this.records[key]
    const { fix } = record ?? {}
    const settle = (state: FixedGame['state']): void => { if (fix!.state !== state) this.save(key, { ...record!, fix: { was: fix!.was, state }, ...(state === 'lost' && { warn: 'lost' }) }) }
    // The first start after the fix.
    if (fix && fix.pid !== app.pid) {
      if (app.doubtful) settle('still')
      else if (sure && app.api !== 0) settle('works')
    }
    if (!app.doubtful || fix || (record && (record.told || record.seen || app.pid !== target))) return
    // Most real DirectX 10 games are old ones of 32 bits. They show the overlay fine, so those get no message, only the word on the page.
    const tell = app.pid === target && app.is64
    if (record && !tell) return
    this.save(key, { program: app.program, title: app.game?.title ?? app.program, ...(app.game && { gameId: app.game.id }), ...(tell && { told: true, warn: 'doubtful' }) })
  }

  private judge(app: App, { drawing, startedAt }: Scene, now: number): OverlayGame['state'] | undefined {
    const record = this.records[app.program.toLowerCase()]
    const { played } = this
    if (record?.fix && record.fix.pid === app.pid) return 'restart'
    if (app.api === 0) {
      // Many programs are in RivaTuner's list and draw nothing. This one is a game, and was on the whole screen.
      if (app.pid !== played?.pid || !(app.game || record)) return undefined
      if (now - Math.max(startedAt(app.pid) ?? played.at, played.at - UNSEEN_AFTER_MS + SURE_MS) < UNSEEN_AFTER_MS) return 'starting'
      // After a fix that worked, something else keeps RivaTuner out.
      if (!record?.fix || record.fix.state === 'works') return 'absent'
      if (record.fix.state !== 'lost') this.save(app.program.toLowerCase(), { ...record, fix: { was: record.fix.was, state: 'lost' }, warn: 'lost' })
      return 'lost'
    }
    if (app.api === DIRECTX_10 && !record?.seen) return app.doubtful ? 'doubtful' : 'starting'
    return drawing ? 'showing' : 'waiting'
  }

  /** The records are replaced, never changed, and have no empty fields. */
  private save(key: string, record: GameRecord): void {
    this.records = { ...this.records, [key]: JSON.parse(JSON.stringify(record)) as GameRecord }
    void this.options.file.save(this.records).catch((error: unknown) => console.error(`The overlay's games were not saved: ${describeError(error)}`))
    this.options.onChange()
  }
}

function failure({ kind }: ProfileAnswer): Result {
  switch (kind) {
    case 'closed': return { ok: false, error: 'RivaTuner is not open. Open it and try again.' }
    case 'refused': return { ok: false, error: 'Nothing was changed. Most often that is because Windows did not get permission. Try again and choose Yes, or do it yourself.' }
    case 'odd': return { ok: false, error: 'Nothing was changed. The app cannot do this for a game with such a name or such settings, but you can do it yourself.' }
    default: return { ok: false, error: 'Nothing was changed, because Windows could not write the file. You can do it yourself.' }
  }
}
