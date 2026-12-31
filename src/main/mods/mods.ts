import { createHash, randomBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, realpath, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { chosenFiles, filesAsked, settleAll, type FileState, type FileStates, type Fomod, type Picks } from '../../shared/fomod'
import type { Found } from '../../shared/deals'
import { blockText, CATEGORY_COLOURS, isRefusal, MOST_CATEGORIES, MOST_SETS, OTHER_PLACE, type Block, type CategoryColour, type FoundMod, type GameMods, type IfChanged, type ImportedSet, type ModAnswer, type ModChange, type ModConflict, type ModHealth, type ModLink, type ModNeed, type ModPickResult, type ModPlan, type ModPlanResult, type ModResult, type ModShare, type ModsState, type OpenMods, type OwnMod, type OwnModDetails, type OwnModFile, type PickedMod } from '../../shared/mods'
import type { PluginList, PluginsChange } from '../../shared/plugins'
import type { Game, Result } from '../../shared/types'
import { isShared } from '../added/folder'
import { describeError } from '../errors'
import { isMissing } from '../providers/system'
import { isInside, samePath } from '../storage/steam-leftovers'
import { isOnline, lookForAntiCheat, type Look } from './anti-cheat'
import { unpackArchive, type UnpackedFile } from './archive'
import { conflictsOf, letWin, sharesOf, unusedOf } from './conflicts'
import { copyFound, filesOf } from './foreign'
import { olderThan, versionOfGame } from './game-version'
import { checkHealth, emptyIn, needsOf } from './health'
import { apply, CannotChange, ChangedMeanwhile, checkWay, keepCopy, lookAt, missingFolders, PART, removeEmpty, type Content, type Step } from './files'
import { findInstaller, MOST_PICTURE, parseFomod, pictureType, resolveFiles } from './fomod'
import { BadArchive } from './limits'
import { hasPlugins, readPlugins, savePlugins, undoPlugins } from './load-order'
import { checkPath, folderName, foldersOf, isProgram, keyOf } from './names'
import { findMods, idOf, modFolders, modName, outerOf, readFolders, suggest, withoutOuter, type FoundEntry, type Folders, type Suggestion } from './places'
import { contentOf, logged, versionOf, winners, withVersion, type Learned, type NexusSource, type Placed, type SavedGame, type SavedMod, type SavedMods, type SavedVersion } from './record'
import { compareSet, fillSets, MOST_SET_BYTES, readSet, toSaved, writeSet, type SetFile } from './sets'
import { isItem, type Workshop } from './workshop'

export interface ModsOptions {
  games(): Game[]
  /** The app's own folder for copies of mods and for files of games that a mod replaced. */
  folder: string
  file: { load(): Promise<SavedMods>; save(mods: SavedMods): Promise<void> }
  /** Whether any game is open. Heavy disk work then waits. */
  gameOpen(): Promise<boolean>
  /** Whether a program runs from this folder. Rejects when that is not known. */
  runsFrom(folder: string): Promise<boolean>
  workshop: Pick<Workshop, 'libraries' | 'items' | 'learnNames'>
  /** Both ask the user, with a window of Windows. */
  chooseArchive(): Promise<string | undefined>
  chooseFolder(from: string): Promise<string | undefined>
  /** Ask where to save a set, and which file to read. */
  chooseExport(name: string): Promise<string | undefined>
  chooseImport(): Promise<string | undefined>
  /** Where games from Bethesda keep the list of their plugins. */
  localAppData?: string
  /** Moves something to the Recycle Bin. */
  bin(path: string): Promise<void>
  openFolder(path: string): Promise<void>
  openUri(address: string): Promise<void>
  onChange(): void
  now?(): number
  sleep?(ms: number): Promise<void>
}

interface Seen extends Look {
  at: number
  path: string | undefined
  found: number
  workshop: number
  /** Mods whose files in the game are not as the app put them. */
  changed: ReadonlySet<string>
}

interface Picked {
  token: string
  gameId: string
  root: string
  work: string
  folder: string
  file: string
  name: string
  /** Everything in the archive. */
  all: UnpackedFile[]
  /** What the mod adds, and where from the folder that it goes to. */
  files: Chosen[]
  outer?: string
  suggestion: Suggestion
  md5: string
  from?: Origin
  /** The mod that this becomes the new version of. */
  updates?: string
  installer?: { setup: Fomod; root: string; states: FileStates }
}

/** What is known about an archive that the user did not pick from a folder. */
export interface Origin {
  nexus: NexusSource
  /** How Nexus Mods calls the mod. */
  name: string
  learned?: Learned
}

/** Files of a mod that are not as the app put them there. */
type Changed = Map<string, { path: string; gone: boolean }[]>

/** What follows from the saved mods of a game. Worked out once for each change, because the page asks often. */
interface Derived {
  own: SavedMod[]
  shares: Map<string, ModShare[]>
  unused: Set<string>
  needs: Map<string, ModNeed[]>
  /** Mods that are on and lack something, or are on for nothing. */
  wrong: Set<string>
}

interface Chosen extends UnpackedFile {
  /** Its path in the archive. */
  from: string
}
const asItIs = (file: UnpackedFile): Chosen => ({ ...file, from: file.path })

const FRESH_MS = 10 * 60_000
const WAIT_MS = 10_000
/** How often a long look asks whether a game was opened. */
const ASK_EVERY_MS = 5_000
const MOST_SHOWN = 300
const SPARE_BYTES = 512 * 1024 * 1024
const TELL_EVERY_MS = 200

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const newId = (): string => randomBytes(6).toString('hex')
const files = (count: number): string => (count === 1 ? '1 file' : `${count.toLocaleString('en')} files`)
const modsText = (count: number): string => (count === 1 ? '1 mod' : `${count.toLocaleString('en')} mods`)

class Stopped extends Error {}
/** The user has to say first what to do with these. */
class Ask extends Error {
  constructor(readonly changed: string[]) {
    super()
  }
}

interface Next {
  steps: Step[]
  placed: Placed[]
  folders: string[]
  /** Copies of files of the game that are back in the game after this. */
  spent: Content[]
  /** How many files were changed by something else and stay as they are. */
  left: number
  /** How many of those that were replaced have a copy in the app's folder now. */
  kept: number
}

/** Finds mods that are there, and adds mods to games so that every change can be taken back. */
export class Mods {
  private readonly seen = new Map<string, Seen>()
  private open?: { gameId: string; folder?: string; looking: boolean; block?: Block; found: FoundMod[]; manager?: string; changed: Changed; stuck?: string; version?: string; plugins?: boolean }
  private readonly derived = new WeakMap<SavedGame, Derived>()
  /** What was on and in which order before the last change of that. */
  private last?: { gameId: string; words: string; mods: { id: string; on: boolean }[] }
  private imported?: { token: string; gameId: string; file: SetFile }
  private left?: { left: number; waiting?: true }
  private work?: { gameId: string; done: number; total: number }
  private picked?: Picked
  /** Only one change at a time, and none while one is being looked into. */
  private busy?: Promise<unknown>
  private looking = false
  private closed = false
  private started = false
  private toldAt = 0
  /** When no game was open for the last time. */
  private askedAt = 0
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  private constructor(private readonly options: ModsOptions, private saved: SavedMods) {
    this.now = options.now ?? Date.now
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  static async open(options: ModsOptions): Promise<Mods> {
    return new Mods(options, await options.file.load())
  }

  /** Undoes what was cut short, for example by a power cut. */
  async start(): Promise<void> {
    await rm(this.unpacking, { recursive: true, force: true }).catch(() => undefined)
    for (const [gameId, game] of Object.entries(this.saved)) {
      if (game.work) await this.alone(() => this.recover(gameId)).catch(() => undefined)
    }
    this.options.onChange()
  }

  /** Waits for a change that is under way, so that no game is left with half of one. */
  async close(): Promise<void> {
    this.closed = true
    await this.busy?.catch(() => undefined)
    await rm(this.unpacking, { recursive: true, force: true }).catch(() => undefined)
  }

  /** Missing until the page was opened once, unless there are mods. */
  get state(): ModsState | undefined {
    if (!this.started && Object.keys(this.saved).length === 0) return undefined
    const all = this.options.games()
    const installed = new Set(all.filter((game) => game.installed).map(({ id }) => id))
    const games: Record<string, GameMods> = {}
    for (const id of installed) {
      const [seen, own] = [this.seen.get(id), this.saved[id]]
      if (!seen && !own) continue
      const foreign = own?.mods.filter((mod) => mod.foreign && !mod.on).length ?? 0
      const problems = own ? new Set([...this.derive(own).wrong, ...(seen?.changed ?? [])]).size + (own.work ? 1 : 0) : 0
      games[id] = { own: ownOf(own).length, on: countOn(own), workshop: seen?.workshop ?? 0, found: (seen?.found ?? 0) + foreign, ...(seen?.block && { block: seen.block }), ...(own?.work && { stuck: true }), ...(problems > 0 && { problems }) }
    }
    const gone = Object.entries(this.saved).filter(([id, game]) => !installed.has(id) && (game.mods.length > 0 || game.work)).map(([gameId, game]) => ({ gameId, title: game.title, own: game.mods.length, on: countOn(game) }))
    const open = this.openState()
    return { games, gone, ...(this.left && { looking: this.left }), ...(open && { open }), ...(this.work && { work: this.work }) }
  }

  /** How many mods from this app are on in a folder of a game or in folders inside it. */
  modsIn(folder: string): number {
    return Object.values(this.saved).reduce((sum, game) => sum + (isInside(game.root, folder) ? new Set(game.placed.map(({ mod }) => mod)).size : 0), 0)
  }

  /** Looks at every installed game, one at a time. With a game, only at that one, and it is the one whose mods show. */
  async check(gameId?: string): Promise<Result> {
    this.started = true
    if (gameId === undefined) {
      this.options.onChange()
      void this.lookAtAll()
      return { ok: true }
    }
    if (!this.game(gameId) && !this.saved[gameId]) return fail('This game is no longer in your library.')
    const isKnown = this.open?.gameId === gameId && !this.open.looking
    // The page asks each time that its window comes to the front, which can be during a game.
    if (isKnown && !this.saved[gameId]?.work && (await this.options.gameOpen().catch(() => false))) return { ok: true }
    if (this.open?.gameId !== gameId) this.open = { gameId, looking: true, found: [], changed: new Map() }
    this.open.looking = true
    this.options.onChange()
    if (this.saved[gameId]?.work) await this.alone(() => this.recover(gameId)).catch(() => undefined)
    await this.lookAtOpen(gameId)
    return { ok: true }
  }

  /** Asks for an archive, unpacks it in the app's own folder and says what is in it. The game is not changed. */
  async pick(gameId: string): Promise<ModPickResult> {
    // The window can stay open for long, so it is no part of a change.
    const before = await this.guarded(async () => ({ ok: true as const, ready: await this.ready(gameId, true) }))
    if (!before.ok) return before
    const archive = await this.options.chooseArchive()
    if (!archive) return { ok: true }
    return this.pickFile(gameId, archive)
  }

  /** The same for a file that the app has already. `updates`: the mod that it is a newer version of. */
  pickFile(gameId: string, archive: string, from?: Origin, updates?: string): Promise<ModPickResult> {
    return this.guarded(async () => {
      const { root } = await this.ready(gameId, true)
      const old = updates === undefined ? undefined : this.saved[gameId]?.mods.find(({ id }) => id === updates)
      if (updates !== undefined && !old) throw new CannotChange('The mod that this updates is no longer in the app.')
      await this.dropPicked()
      const token = newId()
      const work = win32.join(this.unpacking, token)
      const folders = await readFolders(root)
      try {
        await this.needSpace(this.options.folder, (await lstat(archive)).size)
        const { folder, files } = await unpackArchive(archive, work)
        const name = old?.name ?? (from?.name.replace(/[\x00-\x1f]+|\s+/g, ' ').trim().slice(0, 80) || modName(win32.basename(archive)))
        const paths = files.map(({ path }) => path)
        const outer = outerOf(paths)
        const suggestion = suggest(paths, folders, folderName(name, '').trim() || 'Mod')
        if (old) placeAs(suggestion, old.into)
        const picked: Picked = { token, gameId, root, work, folder, file: win32.basename(archive).slice(0, 200), name, all: files, files: files.map(asItIs), ...(outer && { outer }), suggestion, md5: await md5Of(archive), ...(from && { from }), ...(old && { updates: old.id }) }
        this.picked = picked
        const installer = findInstaller(files)
        if (installer.config) {
          const setup = await readFile(win32.join(folder, installer.config)).then(parseFomod).catch((error: unknown) => {
            // Its files can still be added as they are, with a warning.
            if (error instanceof BadArchive) return undefined
            throw error
          })
          if (setup) picked.installer = { setup, root: installer.root, states: await this.statesFor(picked, setup, folders) }
        }
        return { ok: true, picked: await this.describe(picked) }
      } catch (error) {
        this.picked = undefined
        await rm(work, { recursive: true, force: true }).catch(() => undefined)
        throw error
      }
    })
  }

  /** Takes the answers to the questions of an installer. They can be given again. */
  answer(token: string, answers: Picks): Promise<ModPickResult> {
    return this.guarded(async () => {
      const picked = this.pickedBy(token)
      const { installer, updates } = picked
      if (!installer) throw new CannotChange('This mod has no questions.')
      const { setup, states, root } = installer
      const { chosen, missing } = resolveFiles(chosenFiles(setup, settleAll(setup, answers, states), states), picked.all, root)
      if (chosen.length === 0) throw new CannotChange('With these choices, the mod adds no files. Choose something else.')
      picked.files = chosen.map(({ source, path }) => ({ ...source, path, from: source.path }))
      picked.outer = undefined
      picked.suggestion = suggest(picked.files.map(({ path }) => path), await readFolders(picked.root), folderName(picked.name, '').trim() || 'Mod', true)
      const old = updates && this.saved[picked.gameId]?.mods.find(({ id }) => id === updates)
      if (old) placeAs(picked.suggestion, old.into)
      const { fomod: _, ...rest } = await this.describe(picked)
      return { ok: true, picked: { ...rest, ...(missing.length > 0 && { missing: missing.slice(0, MOST_SHOWN) }) } }
    })
  }

  /** A picture that the installer shows, for the page. Nothing else from the archive can be asked for. */
  async picture(token: string, path: string): Promise<string | undefined> {
    const { picked } = this
    if (picked?.token !== token || !picked.installer) return undefined
    const { setup, root } = picked.installer
    const known = [setup.image, ...setup.steps.flatMap(({ groups }) => groups.flatMap(({ options }) => options.map(({ image }) => image)))]
    if (!known.includes(path)) return undefined
    const key = keyOf([root, path].filter(Boolean).join('\\'))
    const file = picked.all.find((one) => keyOf(one.path) === key)
    if (!file || file.bytes > MOST_PICTURE) return undefined
    const data = await readFile(win32.join(picked.folder, file.path)).catch(() => undefined)
    const type = data && pictureType(data)
    return type && `data:${type};base64,${data.toString('base64')}`
  }

  /** Why the app adds nothing to this game, such as an anti-cheat. */
  async refusal(gameId: string): Promise<string | undefined> {
    if (!this.game(gameId)?.installed) return 'This game is not installed.'
    const { block } = await this.judge(gameId)
    return block && blockText(block).join('. ')
  }

  /** What would go where. `other`: the user chooses a folder of the game first. */
  async plan(token: string, place: string, strip: boolean): Promise<ModPlanResult> {
    const chosen = place === OTHER_PLACE && this.picked?.token === token ? await this.options.chooseFolder(this.picked.root) : undefined
    if (place === OTHER_PLACE && !chosen) return { ok: true }
    return this.guarded(async () => {
      const picked = this.pickedBy(token)
      if (!chosen) return { ok: true, plan: await this.planOf(picked, place, strip) }
      const real = await realpath(chosen).catch(() => '')
      if (!samePath(real, chosen) || !isInside(real, picked.root)) throw new CannotChange('Choose a folder inside the folder of the game.')
      const into = win32.relative(picked.root, real)
      const id = idOf(into)
      const { places } = picked.suggestion
      if (!places.some((one) => one.id === id)) places.push({ id, into })
      return { ok: true, plan: await this.planOf(picked, id, strip) }
    })
  }

  /** Takes the archive from `pick` into the app, and into the game if `on`. */
  add(token: string, place: string, strip: boolean, name: string, on: boolean): Promise<ModAnswer> {
    return this.guarded(async () => {
      const picked = this.pickedBy(token)
      const { game, root } = await this.ready(picked.gameId, true)
      if (!samePath(root, picked.root)) throw new CannotChange('The game has moved. Choose the archive again.')
      const into = this.intoOf(picked, place)
      const targets = this.targetsOf(picked, into, strip)
      const saved = this.savedOf(game, root)
      const id = newId()
      const folder = `mods\\${folderName(name, id)}`
      const vault = this.vaultOf(saved)
      const left = new Map<string, number>()
      for (const [{ from }] of targets) left.set(from, (left.get(from) ?? 0) + 1)
      // Files that nothing in the list names yet are gone again if this is cut short.
      const undo = (): Promise<void> => rm(win32.join(vault, folder), { recursive: true, force: true }).catch(() => undefined)
      const version: SavedVersion = { name, file: picked.file, addedAt: this.now(), folder, into, files: targets.map(([{ bytes, hash }, path]) => ({ path, bytes, hash })), md5: picked.md5, ...(picked.from && { nexus: picked.from.nexus }) }
      const { updates } = picked
      try {
        for (const [{ from }, to] of targets) {
          const target = win32.join(vault, folder, to)
          await mkdir(win32.dirname(target), { recursive: true })
          const uses = left.get(from)! - 1
          left.set(from, uses)
          // An update that does not work leaves the unpacked files for another try.
          await (uses > 0 || updates ? copyFile : rename)(win32.join(picked.folder, from), target)
        }
      } catch (error) {
        await undo()
        throw error
      }
      if (updates) {
        try {
          const note = await this.update(game.id, root, updates, version, on, picked.from?.learned)
          await this.dropPicked()
          return { ok: true, note }
        } catch (error) {
          if (this.saved[game.id]?.mods.some((mod) => mod.folder === folder)) throw error
          await undo()
          if (error instanceof Ask) return fail('Something else has changed files of the mod that is in the game now. Turn that mod off first, and then update it.')
          throw error
        }
      }
      const mod: SavedMod = logged({ ...version, id, on: false, ...(picked.from?.learned && { learned: picked.from.learned }) }, this.now(), 'added')
      await this.dropPicked()
      await this.save(game.id, { ...saved, mods: [...saved.mods, mod], sets: fillSets(saved.sets, mod) })
      if (!on) return { ok: true, note: `${name} was added and is off.` }
      try {
        const { note } = await this.converge(game.id, root, this.saved[game.id]!.mods.map((one) => (one.id === id ? { ...one, on: true } : one)))
        return { ok: true, note: [`${name} is on.`, note].filter(Boolean).join(' ') }
      } catch (error) {
        if (error instanceof Ask) return fail(`${name} was added, but it is off, because other files in the game have changed. Turn it on to choose what happens to them.`)
        if (error instanceof CannotChange) return fail(`${name} was added, but it is off. ${error.message}`)
        throw error
      }
    })
  }

  /** The new version takes the place of the old one, in the order and in sets. The old one stays in the app. */
  private async update(gameId: string, root: string, id: string, version: SavedVersion, on: boolean, learned: Learned | undefined): Promise<string> {
    const saved = this.saved[gameId]
    const old = saved?.mods.find((mod) => mod.id === id)
    if (!saved || !old) throw new CannotChange('The mod that this updates is no longer in the app.')
    const { before } = old
    const { note } = await this.converge(gameId, root, saved.mods.map((mod) => (mod === old ? logged({ ...withVersion(old, version), on, ...(learned && { learned }) }, this.now(), 'updated') : mod)))
    if (before) await this.options.bin(win32.join(this.vaultOf(saved), before.folder)).catch(() => undefined)
    return [`${version.name} was updated${on ? '' : ' and is off'}.`, 'The version from before is kept, so you can go back to it.', note].filter(Boolean).join(' ')
  }

  /** The mods of a game with what says where they come from. */
  modsOf(gameId: string): Pick<SavedMod, 'id' | 'name' | 'file' | 'md5' | 'nexus' | 'skip' | 'quiet'>[] {
    return ownOf(this.saved[gameId]).map(({ id, name, file, md5, nexus, skip, quiet }) => ({ id, name, file, ...(md5 && { md5 }), ...(nexus && { nexus }), ...(skip && { skip }), ...(quiet && { quiet }) }))
  }

  /** Keeps what the pages of mods say about them, by the id of the mod. Not while something else changes, because it can wait. */
  async learn(gameId: string, known: Map<string, Learned>): Promise<void> {
    if (this.busy || known.size === 0) return
    await this.alone(async () => {
      const saved = this.saved[gameId]
      if (saved) await this.save(gameId, { ...saved, mods: saved.mods.map((mod) => (known.has(mod.id) ? { ...mod, learned: known.get(mod.id)! } : mod)) })
    }).catch(() => undefined)
  }

  /** Remembers the page of a mod, or forgets it. */
  link(gameId: string, id: string, nexus: NexusSource | undefined): Promise<ModAnswer> {
    return this.guarded(async () => {
      const saved = this.saved[gameId]
      if (!saved?.mods.some((mod) => mod.id === id)) throw new CannotChange('This list is not up to date. Try again.')
      await this.save(gameId, { ...saved, mods: saved.mods.map((mod) => {
        if (mod.id !== id) return mod
        const { nexus: _, learned: __, skip: ___, ...rest } = mod
        return { ...rest, ...(nexus && { nexus }) }
      }) })
      return { ok: true }
    })
  }

  async drop(): Promise<Result> {
    if (!this.busy) await this.dropPicked()
    return { ok: true }
  }

  change(gameId: string, change: ModChange, ifChanged?: IfChanged): Promise<ModAnswer> {
    return this.guarded(async (): Promise<ModAnswer> => {
      if (change.do === 'found') return this.changeFound(gameId, change.id, change.how)
      if (change.do === 'tidy') return this.removeEmpties(gameId)
      const saved = this.saved[gameId]
      if (!saved) throw new CannotChange('This game has no mods from Game Library.')
      switch (change.do) {
        case 'forget':
          return this.forget(gameId, saved)
        case 'switch':
        case 'remove':
          return this.several(gameId, saved, change, ifChanged)
        case 'order':
        case 'win':
        case 'useSet':
        case 'allOff':
        case 'undo':
        case 'goBack':
        case 'repair':
          break
        default:
          return this.changeWords(gameId, saved, change)
      }
      const { mods, words, note: also } = nextMods(saved, change, this.last?.gameId === gameId ? this.last.mods : undefined, this.now())
      const { root, gone } = await this.ready(gameId, false)
      const { note } = await this.converge(gameId, root, mods, { ...(ifChanged && { ifChanged }), repair: change.do === 'repair', gone, ...(words && { words }) })
      const all = [also, note].filter(Boolean).join(' ')
      return { ok: true, ...(all && { note: all }), ...(words && { undo: true as const }) }
    })
  }

  /** All of them at once. If that does not work, one after another, so that one with a problem does not hold up the rest. */
  private async several(gameId: string, saved: SavedGame, change: { do: 'switch'; ids: string[]; on: boolean } | { do: 'remove'; ids: string[] }, ifChanged: IfChanged | undefined): Promise<ModAnswer> {
    const ids = new Set(change.ids)
    const chosen = ownOf(saved).filter(({ id }) => ids.has(id))
    if (chosen.length !== ids.size || ids.size === 0) throw lost()
    const { root, gone } = await this.ready(gameId, false)
    const how = { ...(ifChanged && { ifChanged }), gone }
    const isOn = change.do === 'switch' && change.on
    const run = async (some: SavedMod[]): Promise<string | undefined> => {
      const wanted = new Set(some.map(({ id }) => id))
      const now = this.saved[gameId]!.mods
      const mods = change.do === 'remove' ? now.filter(({ id }) => !wanted.has(id)) : now.map((mod) => (wanted.has(mod.id) ? { ...mod, on: change.on } : mod))
      // What was there before the first of them is what Undo goes back to.
      const words = change.do === 'switch' ? `${some.length === 1 ? some[0]!.name : modsText(some.length)} ${isOn ? 'on' : 'off'}` : undefined
      return (await this.converge(gameId, root, mods, { ...how, ...(words && { words }) })).note
    }
    const bin = async (mods: SavedMod[]): Promise<boolean> => {
      let isBinned = true
      for (const { folder, before } of mods) {
        await this.options.bin(win32.join(this.vaultOf(saved), folder)).catch(() => { isBinned = false })
        if (before) await this.options.bin(win32.join(this.vaultOf(saved), before.folder)).catch(() => undefined)
      }
      return isBinned
    }
    const [one] = chosen
    const undo = change.do === 'switch' ? { undo: true as const } : {}
    try {
      const note = await run(chosen)
      if (change.do === 'switch') return { ok: true, ...(chosen.length > 1 ? { note: [`${modsText(chosen.length)} ${isOn ? 'are on' : 'are off'}.`, note].filter(Boolean).join(' ') } : note && { note }), ...undo }
      const isBinned = await bin(chosen)
      const [who, copies] = chosen.length === 1 ? [`${one!.name} was`, 'The app’s copy of it'] : [`${modsText(chosen.length)} were`, 'The app’s copies of them']
      const [are, go, still] = chosen.length === 1 ? ['is', 'could not go', 'it is'] : ['are', 'could not all go', 'some are']
      return { ok: true, note: [`${who} removed.`, note, isBinned ? `${copies} ${are} in the Recycle Bin.` : `${copies} ${go} to the Recycle Bin, so ${still} still in the app’s folder.`].filter(Boolean).join(' ') }
    } catch (error) {
      if (chosen.length === 1 || !(error instanceof CannotChange) || this.saved[gameId]!.work) throw error
    }
    const results: ModResult[] = []
    const start = this.saved[gameId]!.mods.map(({ id, on }) => ({ id, on }))
    for (const mod of chosen) {
      if (this.saved[gameId]!.work) {
        results.push({ name: mod.name, ok: false, text: 'Not tried, because the change before it is not finished.' })
        continue
      }
      try {
        const note = await run([mod])
        if (change.do === 'remove') await bin([mod])
        results.push({ name: mod.name, ok: true, text: [change.do === 'remove' ? 'Removed.' : isOn ? 'On.' : 'Off.', note].filter(Boolean).join(' ') })
      } catch (error) {
        const text = error instanceof Ask ? 'Something else has changed its files. Change this one alone, and choose what happens to them.' : error instanceof CannotChange ? error.message : wordsOf(error)
        results.push({ name: mod.name, ok: false, text })
      }
    }
    const good = results.filter(({ ok }) => ok).length
    if (change.do === 'switch') this.last = good > 0 ? { gameId, words: `${modsText(good)} ${isOn ? 'on' : 'off'}`, mods: start } : undefined
    return { ok: true, results, note: `${good} of ${modsText(results.length)} ${change.do === 'remove' ? 'removed' : isOn ? 'turned on' : 'turned off'}.`, ...(good > 0 && undo) }
  }

  // More about mods

  private async asked<T>(ask: () => Promise<T>): Promise<Found<T>> {
    try {
      return { ok: true, data: await ask(), at: this.now() }
    } catch (error) {
      if (error instanceof CannotChange) return fail(error.message)
      console.error(`Reading about mods failed: ${describeError(error)}`)
      return fail(`That did not work. ${describeError(error)}`)
    }
  }

  details(gameId: string, id: string): Promise<Found<OwnModDetails>> {
    return this.asked(async () => {
      const saved = this.saved[gameId]
      const mod = saved?.mods.find((one) => one.id === id)
      if (!saved || !mod) throw lost()
      const { root } = await this.rootOf(gameId)
      const changed = root ? await this.changedIn(gameId, root) : new Map()
      const broken = new Map(([...changed.values()].flat() as { path: string; gone: boolean }[]).map(({ path, gone }) => [keyOf(path), gone]))
      const wanted = winners(saved.mods)
      const placed = new Map(saved.placed.map((one) => [keyOf(one.path), one]))
      const names = new Map(saved.mods.map((one) => [one.id, one.name]))
      const list = mod.files.map(({ path, bytes, hash }): OwnModFile => {
        const winner = wanted.get(keyOf(path))
        const there = placed.get(keyOf(path))
        const isMine = winner?.mod === id
        const state = !mod.on ? 'off' : !isMine ? (winner!.content.hash === hash ? 'same' : 'covered') : broken.has(keyOf(path)) ? (broken.get(keyOf(path)) ? 'missing' : 'changed') : 'used'
        return { path, bytes, state, ...(mod.on && !isMine && { by: names.get(winner!.mod)! }), ...(mod.on && there?.original && { replaces: true as const }) }
      })
      return { notes: mod.notes ?? '', log: (mod.log ?? []).map((one) => ({ ...one, at: new Date(one.at).toISOString() })), files: list.slice(0, MOST_IN_TREE), total: list.length, made: mod.learned?.made ?? [] }
    })
  }

  conflicts(gameId: string): Promise<Found<ModConflict[]>> {
    return this.asked(async () => conflictsOf(ownOf(this.saved[gameId])))
  }

  health(gameId: string): Promise<Found<ModHealth>> {
    return this.asked(async () => {
      const saved = this.saved[gameId]
      const { root, block, manager } = await this.judge(gameId)
      const own = ownOf(saved)
      const version = root ? await versionOfGame(root, this.game(gameId)?.title ?? '') : undefined
      return checkHealth({
        saved, own, block, changed: root ? await this.changedIn(gameId, root) : new Map(), vault: saved && this.vaultOf(saved), older: new Map(own.flatMap((mod) => { const made = olderThan(version, mod.learned ?? {}); return made ? [[mod.id, { made, now: version! }] as const] : [] })),
        empty: root && !block && !manager ? await emptyIn(root, modFolders(await readFolders(root))) : [], plugins: root ? await this.readList(gameId, root).catch(() => undefined) : undefined, stuck: this.openState()?.stuck
      })
    })
  }

  private readList(gameId: string, root: string): Promise<PluginList | undefined> {
    const saved = this.saved[gameId]
    const names = new Map(saved?.mods.map(({ id, name }) => [id, name]))
    const mods = new Map(saved?.placed.map(({ path, mod }) => [keyOf(path), names.get(mod)]))
    return readPlugins(root, this.options.localAppData, this.listsOf(gameId, root), (path) => mods.get(keyOf(path)))
  }
  /** Where lists of plugins from before are. */
  private listsOf(gameId: string, root: string): string {
    return win32.join(this.vaultOf(this.savedOf(this.game(gameId) ?? ({ id: gameId, title: 'Game' } as Game), root)), 'plugins')
  }

  plugins(gameId: string): Promise<Found<PluginList>> {
    return this.asked(async () => {
      const { root } = await this.rootOf(gameId)
      const list = root ? await this.readList(gameId, root) : undefined
      if (!list) throw new CannotChange('This game has no list of plugins that the app knows.')
      return list
    })
  }

  changePlugins(gameId: string, change: PluginsChange): Promise<ModAnswer> {
    return this.guarded(async () => {
      const { root } = await this.ready(gameId, true)
      const kept = this.listsOf(gameId, root)
      if (change.do === 'undo') await undoPlugins(root, this.options.localAppData, kept)
      else await savePlugins(root, this.options.localAppData, kept, change, this.now())
      return { ok: true, note: change.do === 'undo' ? 'The list from before is back.' : 'The list of plugins is saved. The app kept the one from before.' }
    })
  }

  /** Saves a set, or the mods as they are now, as a file. */
  async exportSet(gameId: string, setId: string | undefined): Promise<ModAnswer> {
    const saved = this.saved[gameId]
    const set = saved?.sets.find(({ id }) => id === setId)
    if (!saved || (setId !== undefined && !set)) return fail(lost().message)
    try {
      const text = writeSet(saved, set, ownOf(saved))
      const path = await this.options.chooseExport(folderName(`${saved.title} ${set?.name ?? 'mods'}`, '').trim() || 'Mods')
      if (!path) return { ok: true }
      await writeFile(path, text)
      return { ok: true, note: 'The set is saved. The file has names, versions, notes and the order, and nothing else about this PC.' }
    } catch (error) {
      return fail(`The file could not be saved. ${describeError(error)}`)
    }
  }

  /** Reads a set from a file and says what of it is here. Changes nothing. */
  importSet(gameId: string): Promise<Found<ImportedSet | null>> {
    return this.asked(async () => {
      const path = await this.options.chooseImport()
      if (!path) return null
      const size = await lstat(path).then((info) => (info.isFile() ? info.size : undefined), () => undefined)
      if (size === undefined || size > MOST_SET_BYTES) throw new CannotChange('This file is not a set of mods from Game Library.')
      const file = readSet(await readFile(path, 'utf8'))
      if (!file) throw new CannotChange('This file is not a set of mods from Game Library.')
      const token = newId()
      this.imported = { token, gameId, file }
      return { token, ...compareSet(file, ownOf(this.saved[gameId]), this.game(gameId)?.title ?? '') }
    })
  }

  async openLink(gameId: string, link: ModLink): Promise<Result> {
    const game = this.game(gameId)
    const saved = this.saved[gameId]
    const title = game?.title ?? saved?.title
    if (!title) return fail('This game is no longer in your library.')
    const steam = game?.store === 'steam' && /^[1-9]\d{0,9}$/.test(game.storeGameId) ? game.storeGameId : undefined
    try {
      if (link.to === 'item' && isItem(link.item)) await this.options.openUri(`steam://url/CommunityFilePage/${link.item}`)
      else if (link.to === 'workshop' && steam) await this.options.openUri(`steam://url/SteamWorkshopPage/${steam}`)
      else if (link.to === 'folder') {
        const { root } = await this.rootOf(gameId)
        if (!root) return fail('The folder of this game is not there.')
        await this.options.openFolder(root)
      } else if (link.to === 'kept' && saved) {
        await mkdir(this.vaultOf(saved), { recursive: true })
        await this.options.openFolder(this.vaultOf(saved))
      } else return fail('That page cannot be opened.')
      return { ok: true }
    } catch (error) {
      return fail(`Windows could not open this. ${describeError(error)}`)
    }
  }

  // Looking

  private game(id: string): Game | undefined {
    return this.options.games().find((game) => game.id === id)
  }

  /** Where the files of a game really are, or why the app cannot say. */
  private async rootOf(gameId: string): Promise<{ root?: string; block?: Block }> {
    const game = this.game(gameId)
    const saved = this.saved[gameId]
    const path = game?.installed ? game.installPath : saved?.root
    if (!path || !/^[a-z]:[\\/]/i.test(path)) return { block: { why: 'unknown' } }
    if (/[\\/]windowsapps(?:[\\/]|$)/i.test(path)) return { block: { why: 'protected' } }
    try {
      const root = (await realpath(path)).replace(/\\+$/, '')
      if (!/^[a-z]:\\/i.test(root)) return { block: { why: 'unknown' } }
      if (/\\windowsapps(?:\\|$)/i.test(root)) return { block: { why: 'protected' } }
      if (!(await lstat(root)).isDirectory()) return { block: { why: 'unknown' } }
      if (isShared(root)) return { root, block: { why: 'shared' } }
      const other = Object.entries(this.saved).find(([id, one]) => id !== gameId && one.mods.length > 0 && (isInside(one.root, root) || isInside(root, one.root)))
      return { root, ...(other && { block: { why: 'elsewhere', title: other[1].title } }) }
    } catch (error) {
      if (!isMissing(error)) return { block: { why: game?.store === 'xbox' ? 'protected' : 'unreadable' } }
      const isDrive = await lstat(win32.parse(path).root).then(() => true, () => false)
      return { block: { why: isDrive ? 'gone' : 'unplugged' } }
    }
  }

  /** Always looks again, because an update can bring an anti-cheat. */
  private async judge(gameId: string, rest?: () => Promise<void>): Promise<Look & { root?: string }> {
    const game = this.game(gameId)
    const { root, block } = await this.rootOf(gameId)
    if (game && isOnline(game, root ? win32.basename(root) : '')) return { ...(root && { root }), block: { why: 'online' } }
    if (!root || block) return { ...(root && { root }), ...(block && { block }) }
    return { root, ...(await lookForAntiCheat(root, rest)) }
  }

  private async lookAtOpen(gameId: string): Promise<void> {
    const look = await this.judge(gameId)
    const { found: entries, workshop } = await this.findIn(gameId, look)
    const found = entries.map(({ mod }) => mod)
    const changed: Changed = look.root ? await this.changedIn(gameId, look.root) : new Map()
    const version = look.root && this.saved[gameId]?.mods.some(({ learned }) => learned?.made || learned?.broken) ? await versionOfGame(look.root, this.game(gameId)?.title ?? '') : undefined
    const plugins = look.root ? await hasPlugins(look.root, this.options.localAppData) : false
    const { open } = this
    if (open?.gameId !== gameId) return
    this.note(gameId, look, found.length, workshop.length, changed)
    this.open = { gameId, looking: false, found: [...workshop, ...found], changed, ...(look.root && { folder: look.root }), ...(look.block && { block: look.block }), ...(look.manager && { manager: look.manager }), ...(open.stuck && { stuck: open.stuck }), ...(version && { version }), ...(plugins && { plugins }) }
    this.options.onChange()
    if (workshop.length > 0 && (await this.options.workshop.learnNames(workshop.flatMap(({ item }) => item ?? [])))) {
      const named = await this.workshopOf(gameId)
      if (this.open?.gameId !== gameId) return
      this.open.found = [...named, ...found]
      this.options.onChange()
    }
  }

  private async workshopOf(gameId: string, libraries?: string[]): Promise<FoundMod[]> {
    const game = this.game(gameId)
    if (game?.store !== 'steam' || !/^\d{1,10}$/.test(game.storeGameId)) return []
    return this.options.workshop.items(game.storeGameId, libraries ?? (await this.options.workshop.libraries()))
  }

  private async findIn(gameId: string, { root, manager }: Look & { root?: string }, libraries?: string[]): Promise<{ found: FoundEntry[]; workshop: FoundMod[] }> {
    const workshop = await this.workshopOf(gameId, libraries)
    if (!root) return { found: [], workshop }
    // Each file, and every folder that has one.
    const placed = new Set((this.saved[gameId]?.placed ?? []).flatMap(({ path }) => [path, ...foldersOf(path)]).map(keyOf))
    const found = await findMods(root, await readFolders(root), (path) => placed.has(keyOf(path)), manager)
    const kept = new Set((this.saved[gameId]?.mods ?? []).filter(({ foreign, on }) => foreign && !on).map(({ into, file }) => keyOf(win32.join(into, file))))
    const isLeft = async ({ paths, isFolder }: FoundEntry): Promise<boolean> => isFolder && kept.has(keyOf(paths[0]!)) && !(await readdir(win32.join(root, paths[0]!), { recursive: true, withFileTypes: true }).catch(() => [])).some((entry) => !entry.isDirectory())
    const left = await Promise.all(found.map(isLeft))
    return { found: found.filter((_, i) => !left[i]), workshop }
  }

  private note(gameId: string, { block, manager }: Look, found: number, workshop: number, changed: Changed): void {
    this.seen.set(gameId, { at: this.now(), path: this.game(gameId)?.installPath, found, workshop, changed: new Set(changed.keys()), ...(block && { block }), ...(manager && { manager }) })
  }

  private async lookAtAll(): Promise<void> {
    if (this.looking) return
    this.looking = true
    try {
      const libraries = await this.options.workshop.libraries()
      const waiting = (): Game[] => this.options.games().filter((game) => {
        const seen = this.seen.get(game.id)
        return game.installed && !(seen && seen.path === game.installPath && this.now() - seen.at < FRESH_MS)
      })
      for (let [game, ...others] = waiting(); game && !this.closed; [game, ...others] = waiting()) {
        this.left = { left: others.length + 1 }
        this.tell()
        await this.rest()
        const look = await this.judge(game.id, () => this.rest())
        const { found, workshop } = await this.findIn(game.id, look, libraries)
        this.note(game.id, look, found.length, workshop.length, look.root ? await this.changedIn(game.id, look.root) : new Map())
      }
    } catch (error) {
      if (!(error instanceof Stopped)) console.error(`Looking for mods failed: ${describeError(error)}`)
    } finally {
      this.looking = false
      this.left = undefined
      this.options.onChange()
    }
  }

  /** Leaves the disk alone for a moment, and for as long as a game is open. */
  private async rest(): Promise<void> {
    while (this.now() - this.askedAt > ASK_EVERY_MS && (await this.options.gameOpen().catch(() => false))) {
      if (this.closed) throw new Stopped()
      if (this.left && !this.left.waiting) {
        this.left = { ...this.left, waiting: true }
        this.options.onChange()
      }
      await this.sleep(WAIT_MS)
    }
    if (this.closed) throw new Stopped()
    if (this.left?.waiting) this.left = { left: this.left.left }
    if (this.now() - this.askedAt > ASK_EVERY_MS) this.askedAt = this.now()
    await this.sleep(1)
  }

  /** Files that are not as the app put them there, by mod. Reads only those whose size or time says so. */
  private async changedIn(gameId: string, root: string): Promise<Changed> {
    const changed: Changed = new Map()
    for (const { path, mod, content, mtime } of this.saved[gameId]?.placed ?? []) {
      const info = await lstat(win32.join(root, path)).catch(() => undefined)
      if (info?.size === content.bytes && Math.abs(info.mtimeMs - mtime) < 2) continue
      if (info?.size === content.bytes && (await lookAt(root, path).catch(() => undefined))?.hash === content.hash) continue
      changed.set(mod, [...(changed.get(mod) ?? []), { path, gone: !info }])
    }
    return changed
  }

  private derive(game: SavedGame): Derived {
    const known = this.derived.get(game)
    if (known) return known
    const own = ownOf(game)
    const [shares, unused, needs] = [sharesOf(own), unusedOf(own), needsOf(own)]
    const wrong = new Set(own.filter(({ id, on }) => on && (unused.has(id) || needs.get(id)!.some(({ state }) => state !== 'on'))).map(({ id }) => id))
    const derived = { own, shares, unused, needs, wrong }
    this.derived.set(game, derived)
    return derived
  }

  private openState(): OpenMods | undefined {
    const { open } = this
    if (!open) return undefined
    const saved = this.saved[open.gameId]
    const derived = saved && this.derive(saved)
    const categories = saved?.categories ?? []
    const own = (derived?.own ?? []).map((mod): OwnMod => {
      const { id, name, file, addedAt, on, files, into, nexus, before, learned, notes, quiet, skip } = mod
      const category = categories.find((one) => one.id === mod.category)?.name ?? learned?.category
      const needs = derived!.needs.get(id)!
      const made = open.version && learned && olderThan(open.version, learned)
      const changed = open.changed.get(id)?.length
      return {
        id, name, file, addedAt: new Date(addedAt).toISOString(), on, into, files: files.length, bytes: sizeOf(mod), shares: derived!.shares.get(id)!, ...(on && changed && { changed }), ...(derived!.unused.has(id) && { unused: true as const }),
        ...(nexus && { nexus: { domain: nexus.domain, modId: nexus.modId, fileId: nexus.fileId }, ...(nexus.version && { version: nexus.version }) }), ...(before && { before: { ...(before.nexus?.version && { version: before.nexus.version }) } }),
        ...(category && { category }), ...(needs.length > 0 && { needs }), ...(made && { older: { made, now: open.version! } }), ...(notes && { noted: true as const }), ...(quiet && { quiet }), ...(skip && { skip })
      }
    })
    const here = new Set(own.map(({ id }) => id))
    const now = own.filter(({ on }) => on).map(({ id }) => id).join()
    const sets = (saved?.sets ?? []).map(({ id, name, mods, wants = [] }) => {
      const on = mods.filter((one) => one.on && here.has(one.id)).map((one) => one.id)
      return { id, name, on: on.length, current: on.join() === now, mods: on, wants: wants.map(({ name: title, modId, fileId }) => ({ name: title, modId, fileId })) }
    })
    const { gameId, folder, looking, block, found, manager, stuck, plugins } = open
    const kept = (saved?.mods ?? []).filter(({ foreign, on }) => foreign && !on).map((mod): FoundMod => ({ id: mod.id, name: mod.name, from: mod.into, bytes: sizeOf(mod), off: true, kept: true }))
    return {
      gameId, title: this.game(gameId)?.title ?? saved?.title ?? '', looking, own, found: [...found, ...kept], sets, categories,
      keptBytes: (saved?.placed ?? []).reduce((sum, { original }) => sum + (original?.bytes ?? 0), 0) + (saved?.mods ?? []).reduce((sum, { before }) => sum + (before ? sizeOf(before) : 0), 0),
      ...(folder && { folder }), ...(block && { block }), ...(manager && { manager }), ...(plugins && { plugins }), ...(this.last?.gameId === gameId && { undo: this.last.words }),
      ...(saved?.work && { stuck: stuck ?? 'The last change was cut short, and the app has not put everything back yet.' })
    }
  }

  // Changing

  private get unpacking(): string {
    return win32.join(this.options.folder, 'unpacking')
  }
  private vaultOf({ folder }: SavedGame): string {
    return win32.join(this.options.folder, folder)
  }

  private savedOf(game: Game, root: string): SavedGame {
    return this.saved[game.id] ?? { title: game.title, root, folder: folderName(game.title, idOf(game.id)), mods: [], placed: [], folders: [], sets: [] }
  }

  private async save(gameId: string, game: SavedGame | undefined): Promise<void> {
    const { [gameId]: _, ...others } = this.saved
    const next = game ? { ...others, [gameId]: game } : others
    await this.options.file.save(next)
    this.saved = next
  }

  private alone<T>(run: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new CannotChange('The app is closing.'))
    if (this.busy) return Promise.reject(new CannotChange('Wait until the last change is done.'))
    const task = run()
    this.busy = task
    return task.finally(() => {
      this.busy = undefined
      this.work = undefined
      this.options.onChange()
    })
  }

  /** One at a time, with every reason in words. */
  private async guarded<T extends { ok: boolean }>(run: () => Promise<T>): Promise<T | ReturnType<typeof fail> | (ReturnType<typeof fail> & { changed: string[] })> {
    try {
      return await this.alone(run)
    } catch (error) {
      if (error instanceof Ask) return { ...fail('Something else has changed files of these mods.'), changed: error.changed.slice(0, MOST_SHOWN) }
      if (error instanceof CannotChange || error instanceof BadArchive) return fail(error.message)
      console.error(`A change to mods failed: ${describeError(error)}`)
      return fail(`That did not work. ${describeError(error)}`)
    } finally {
      const id = this.open?.gameId
      if (id && !this.closed) void this.lookAtOpen(id).catch(() => undefined)
    }
  }

  /** Everything that has to be true before a file of a game may change. `adding`: also what is needed for more than taking mods out. */
  private async ready(gameId: string, adding: boolean): Promise<{ game: Game; root: string; gone: boolean }> {
    if (this.saved[gameId]?.work) await this.recover(gameId)
    const game = this.game(gameId)
    const { root, block } = await this.judge(gameId)
    if (block && (adding || !isRefusal(block))) throw new CannotChange(blockText(block).join('. '))
    if (adding && !game?.installed) throw new CannotChange('This game is not installed.')
    if (!root) throw new CannotChange('The folder of this game is not there.')
    await this.mustBeClosed(root)
    return { game: game!, root, gone: !game?.installed }
  }

  private async mustBeClosed(root: string): Promise<void> {
    if (await this.options.gameOpen()) throw new CannotChange('A game is open. Close it first.')
    const runs = await this.options.runsFrom(root).catch(() => {
      throw new CannotChange('Windows did not say whether this game is open, so nothing was changed. Try again.')
    })
    if (runs) throw new CannotChange('A program in the folder of this game is open. Close it first.')
  }

  private async needSpace(folder: string, bytes: number): Promise<void> {
    await mkdir(this.options.folder, { recursive: true })
    const space = await statfs(folder).catch(() => undefined)
    if (space && space.bsize * space.bavail < bytes + SPARE_BYTES) throw new CannotChange(`There is not enough space on ${folder[0]!.toUpperCase()}: for this.`)
  }

  /** Makes the game have exactly the files of these mods. Either all of it happens or nothing. */
  private async converge(gameId: string, root: string, mods: SavedMod[], how: { ifChanged?: IfChanged; repair?: boolean; gone?: boolean; /** What it was, for the button that takes it back. */ words?: string } = {}): Promise<{ note?: string }> {
    const saved = this.saved[gameId]!
    const vault = this.vaultOf(saved)
    const next = await this.prepare(saved, root, vault, mods, how)
    // Taking mods out is always possible. Files of a mod go in only where that is allowed.
    const puts = next.steps.filter(({ after }) => after?.at.startsWith('mods\\'))
    if (puts.length > 0) {
      if (how.gone) throw new CannotChange('This game is not installed, so mods can only be turned off.')
      const { block } = await this.judge(gameId)
      if (block) throw new CannotChange(isRefusal(block) ? `${blockText(block).join('. ')} Use Turn all off to take out the mods that are on.` : blockText(block).join('. '))
      await this.needSpace(root, puts.reduce((sum, { after }) => sum + after!.bytes, 0))
    }
    await this.save(gameId, { ...saved, root, work: { steps: next.steps, folders: next.folders } })
    try {
      let done = 0
      for (const { path, before, after } of next.steps) {
        await apply(root, vault, path, before, after)
        this.work = { gameId, done: ++done, total: next.steps.length }
        this.tell()
      }
      const folders = await this.tidy(root, [...saved.folders, ...next.folders], next.placed)
      const placed = await Promise.all(next.placed.map(async (one) => ({ ...one, mtime: await lstat(win32.join(root, one.path)).then(({ mtimeMs }) => mtimeMs, () => 0) })))
      const { work: _, ...clean } = this.saved[gameId]!
      const was = new Map(saved.mods.map((mod) => [mod.id, mod.on]))
      const at = this.now()
      await this.save(gameId, { ...clean, mods: mods.map((mod) => (was.has(mod.id) && was.get(mod.id) !== mod.on && !isNew(mod, at) ? logged(mod, at, mod.on ? 'on' : 'off') : mod)), placed, folders })
      this.last = how.words ? { gameId, words: how.words, mods: saved.mods.map(({ id, on }) => ({ id, on })) } : undefined
    } catch (error) {
      const problem = await this.recover(gameId).then(() => undefined, (again: unknown) => again)
      if (problem) throw new CannotChange(`${wordsOf(error)} Not everything could be put back yet. The app has copies of all files, and tries again when you open this page or start the app.`)
      throw new CannotChange(`${wordsOf(error)} Everything is as it was before.`)
    }
    for (const { at } of next.spent) await rm(win32.join(vault, at), { force: true }).catch(() => undefined)
    await removeEmpty(vault, next.spent.flatMap(({ at }) => at.split('\\').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('\\'))))
    const notes = [
      next.left > 0 && `${files(next.left)} stayed as ${next.left === 1 ? 'it is' : 'they are'}, because something else has changed ${next.left === 1 ? 'it' : 'them'}.`,
      next.kept > 0 && `The app has a copy of ${files(next.kept)} that it replaced. Kept files, under More, shows ${next.kept === 1 ? 'it' : 'them'}.`
    ].filter(Boolean)
    return notes.length > 0 ? { note: notes.join(' ') } : {}
  }

  /** Works out what to do, and makes a copy of every file that will not be there afterwards. Changes nothing in the game. */
  private async prepare(saved: SavedGame, root: string, vault: string, mods: SavedMod[], { ifChanged, repair, gone }: { ifChanged?: IfChanged; repair?: boolean; gone?: boolean }): Promise<Next> {
    const wanted = winners(mods)
    const placed = new Map(saved.placed.map((one) => [keyOf(one.path), one]))
    const next: Next = { steps: [], placed: [], folders: [], spent: [], left: 0, kept: 0 }
    const changed: string[] = []
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const run = `originals\\${stamp} ${newId()}`
    const keep = (path: string, hash: string): Promise<Content> => keepCopy(root, vault, path, `${run}\\${path}`, hash)
    try {
      await this.compare(root, wanted, placed, next, changed, keep, { ...(ifChanged && { ifChanged }), repair: repair === true, gone: gone === true })
      if (changed.length > 0) throw new Ask(changed)
      next.folders = await missingFolders(root, next.steps.filter(({ after }) => after).map(({ path }) => path))
      return next
    } catch (error) {
      // The game has not changed, so nobody needs these copies.
      await rm(win32.join(vault, run), { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }

  /** Decides for each file what is there, what should be there and what the game had. */
  private async compare(root: string, wanted: ReturnType<typeof winners>, placed: Map<string, Placed>, next: Next, changed: string[], keep: (path: string, hash: string) => Promise<Content>, { ifChanged, repair, gone }: { ifChanged?: IfChanged; repair: boolean; gone: boolean }): Promise<void> {
    for (const key of new Set([...placed.keys(), ...wanted.keys()])) {
      const [old, want] = [placed.get(key), wanted.get(key)]
      const path = old?.path ?? want!.path
      if (old && want && old.content.hash === want.content.hash && !repair) {
        next.placed.push({ ...old, mod: want.mod, content: want.content })
        continue
      }
      const now = await lookAt(root, path)
      if (!old) {
        const original = now && (await keep(path, now.hash))
        if (now?.hash !== want!.content.hash) next.steps.push({ path, ...(original && { before: original }), after: want!.content })
        next.placed.push({ path, mod: want!.mod, content: want!.content, ...(original && { original }), mtime: 0 })
        continue
      }
      // A game that is not installed gets nothing back that is not there any more.
      const back = gone && !now ? undefined : old.original
      const goal = want?.content ?? back
      const add = (before: Content | undefined, original = old.original): void => {
        if (before?.hash !== goal?.hash) next.steps.push({ path, ...(before && { before }), ...(goal && { after: goal }) })
        if (want) next.placed.push({ path, mod: want.mod, content: want.content, ...(original && { original }), mtime: 0 })
        else if (old.original && goal === old.original) next.spent.push(old.original)
      }
      if (!now) add(undefined)
      else if (now.hash === old.content.hash) add(old.content)
      else if (now.hash === old.original?.hash) add(old.original)
      else if (now.hash === goal?.hash) add(goal)
      else if (!ifChanged && !repair) changed.push(path)
      else if (ifChanged === 'keep') {
        next.left++
        if (want) next.placed.push({ ...old, mod: want.mod, content: want.content })
      } else {
        const copy = await keep(path, now.hash)
        next.kept++
        // What is there now came with an update, so it is what the game has without mods.
        add(copy, old.original && want ? copy : old.original)
      }
    }
  }

  /** Removes empty folders that the app made. Gives the ones that still have something of a mod in them. */
  private async tidy(root: string, folders: string[], placed: Placed[]): Promise<string[]> {
    const inUse = (folder: string): boolean => placed.some(({ path }) => keyOf(path).startsWith(`${keyOf(folder)}\\`))
    const all = [...new Set(folders)]
    await removeEmpty(root, all.filter((folder) => !inUse(folder)))
    return all.filter(inUse)
  }

  /** Puts everything back that a change which was cut short has done. Can be done again. Files that something else has changed since stay. */
  private async recover(gameId: string): Promise<void> {
    const saved = this.saved[gameId]
    if (!saved?.work) return
    const { root, work } = saved
    try {
      if (!(await lstat(root).then((info) => info.isDirectory(), () => false))) throw new CannotChange('The folder of the game is not there now.')
      await this.mustBeClosed(root)
      for (const { path, before, after } of [...work.steps].reverse()) {
        await checkWay(root, path)
        await rm(win32.join(root, `${path}${PART}`), { force: true })
        await apply(root, this.vaultOf(saved), path, after, before).catch((error: unknown) => {
          if (!(error instanceof ChangedMeanwhile)) throw error
        })
      }
      await removeEmpty(root, work.folders)
      const { work: _, ...clean } = saved
      await this.save(gameId, clean)
      if (this.open?.gameId === gameId) this.open.stuck = undefined
    } catch (error) {
      if (this.open?.gameId === gameId) this.open.stuck = `The last change was cut short. ${wordsOf(error)}`
      throw error
    }
  }

  /** What the app only notes down. No file of the game changes, so this works while it is open too. */
  private async changeWords(gameId: string, saved: SavedGame, change: WordChange): Promise<ModAnswer> {
    const put = async (patch: Partial<SavedGame>, note?: string): Promise<ModAnswer> => {
      await this.save(gameId, { ...saved, ...patch })
      return { ok: true, ...(note && { note }) }
    }
    const mod = (id: string, edit: (mod: SavedMod) => SavedMod): Promise<ModAnswer> => {
      if (!saved.mods.some((one) => one.id === id)) throw lost()
      return put({ mods: saved.mods.map((one) => (one.id === id ? edit(one) : one)) })
    }
    const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
    const { sets, categories = [] } = saved
    const setOf = (id: string): SavedGame['sets'][number] => {
      const set = sets.find((one) => one.id === id)
      if (!set) throw lost()
      return set
    }
    const tooMany = `A game can have up to ${MOST_SETS} sets.`
    switch (change.do) {
      case 'deleteSet':
        return put({ sets: sets.filter(({ id }) => id !== change.id) })
      case 'saveSet': {
        const mods = ownOf(saved).map(({ id, on }) => ({ id, on }))
        const known = sets.find(({ name }) => same(name, change.name))
        if (!known && sets.length >= MOST_SETS) return fail(tooMany)
        return put({ sets: known ? sets.map((set) => (set === known ? { id: set.id, name: set.name, mods } : set)) : [...sets, { id: newId(), name: change.name, mods }] })
      }
      case 'renameSet':
      case 'copySet': {
        const set = setOf(change.id)
        if (sets.some((one) => one !== (change.do === 'renameSet' ? set : undefined) && same(one.name, change.name))) return fail('Another set has this name already.')
        if (change.do === 'renameSet') return put({ sets: sets.map((one) => (one === set ? { ...one, name: change.name } : one)) })
        return sets.length >= MOST_SETS ? fail(tooMany) : put({ sets: [...sets, { ...set, id: newId(), name: change.name }] })
      }
      case 'inSet': {
        const set = setOf(change.id)
        const ids = new Set(change.ids)
        const known = new Set(set.mods.map(({ id }) => id))
        // New ones come after those that the set has, as in the list.
        const more = ownOf(saved).filter(({ id }) => ids.has(id) && !known.has(id)).map(({ id }) => ({ id, on: change.on }))
        return put({ sets: sets.map((one) => (one === set ? { ...set, mods: [...set.mods.map((mod) => (ids.has(mod.id) ? { ...mod, on: change.on } : mod)), ...(change.on ? more : [])] } : one)) }, `${modsText(ids.size)} ${ids.size === 1 ? 'is' : 'are'} ${change.on ? 'in' : 'no longer in'} ${set.name}.`)
      }
      case 'importSet': {
        const { imported } = this
        if (imported?.token !== change.token || imported.gameId !== gameId) throw lost()
        if (sets.some(({ name }) => same(name, change.name))) return fail('Another set has this name already.')
        if (sets.length >= MOST_SETS) return fail(tooMany)
        this.imported = undefined
        const set = toSaved(newId(), change.name, compareSet(imported.file, ownOf(saved), saved.title))
        return put({ sets: [...sets, set] }, set.wants ? `${change.name} is in your sets. ${set.wants.length === 1 ? 'The mod' : `The ${set.wants.length} mods`} that you do not have yet will take ${set.wants.length === 1 ? 'its place' : 'their places'} in it when you add ${set.wants.length === 1 ? 'it' : 'them'}.` : `${change.name} is in your sets.`)
      }
      case 'category': {
        const ids = new Set(change.ids)
        const { name } = change
        const known = name === undefined ? undefined : categories.find((one) => same(one.name, name))
        if (name !== undefined && !known && categories.length >= MOST_CATEGORIES) return fail(`A game can have up to ${MOST_CATEGORIES} categories of your own.`)
        const category = name === undefined ? undefined : known ?? { id: newId(), name, colour: colourFor(name) }
        return put({
          ...(category && !known && { categories: [...categories, category] }),
          mods: saved.mods.map((one) => { if (!ids.has(one.id)) return one; const { category: _, ...rest } = one; return { ...rest, ...(category && { category: category.id }) } })
        })
      }
      case 'editCategory': {
        if (categories.some(({ id, name }) => id !== change.id && same(name, change.name))) return fail('Another category has this name already.')
        const { name, colour } = change
        if (change.id === undefined) return categories.length >= MOST_CATEGORIES ? fail(`A game can have up to ${MOST_CATEGORIES} categories of your own.`) : put({ categories: [...categories, { id: newId(), name, colour }] })
        if (!categories.some(({ id }) => id === change.id)) throw lost()
        return put({ categories: categories.map((one) => (one.id === change.id ? { id: one.id, name, colour } : one)) })
      }
      case 'deleteCategory':
        return put({ categories: categories.filter(({ id }) => id !== change.id), mods: saved.mods.map((one) => { if (one.category !== change.id) return one; const { category: _, ...rest } = one; return rest }) })
      case 'notes':
        return mod(change.id, ({ notes: _, ...rest }) => ({ ...rest, ...(change.text && { notes: change.text }) }))
      case 'skip':
        return mod(change.id, ({ skip: _, ...rest }) => ({ ...rest, ...(change.fileId && { skip: change.fileId }) }))
      case 'quiet': {
        const ids = new Set(change.ids)
        return put({ mods: saved.mods.map((one) => { if (!ids.has(one.id)) return one; const { quiet: _, ...rest } = one; return { ...rest, ...(change.on && { quiet: true as const }) } }) })
      }
    }
  }

  // Mods that something else put there

  /** Takes them out and puts them back in the same way as own ones. Nothing changes in the game before the app has a copy of every file. */
  private async changeFound(gameId: string, id: string, how: 'off' | 'on' | 'delete' | 'takeOver'): Promise<ModAnswer> {
    const known = this.saved[gameId]?.mods.find((mod) => mod.id === id && mod.foreign)
    // What cannot come back does not go out, so this needs all that adding needs.
    const { game, root } = await this.ready(gameId, true)
    if (known) return this.changeKept(gameId, root, known, how)
    if (how === 'on') throw lost()
    const look = await this.judge(gameId)
    const entry = (await this.findIn(gameId, look)).found.find(({ mod }) => mod.id === id)
    if (!entry) throw lost()
    const list = await filesOf(root, entry)
    const total = list.reduce((sum, { info }) => sum + info.size, 0)
    await this.needSpace(this.options.folder, total)
    const before = this.saved[gameId]
    const saved = this.savedOf(game, root)
    const vault = this.vaultOf(saved)
    const { mod, placed, folders } = await copyFound(root, vault, entry, list, newId(), this.now(), (done) => {
      this.work = { gameId, done, total: list.length }
      this.tell()
    })
    const undo = async (): Promise<void> => {
      if (this.saved[gameId]?.work) return
      await this.save(gameId, before)
      await rm(win32.join(vault, mod.folder), { recursive: true, force: true }).catch(() => undefined)
    }
    const taken: SavedGame = { ...saved, placed: [...saved.placed, ...placed], folders: [...saved.folders, ...folders] }
    if (how === 'takeOver') {
      await this.save(gameId, { ...taken, mods: [...saved.mods, logged(mod, this.now(), 'takenOver')] })
      return { ok: true, note: `${mod.name} is now one of your mods. No file in the game has changed.` }
    }
    // It wins over nothing, so own mods come after it.
    await this.save(gameId, { ...taken, mods: [{ ...mod, foreign: true }, ...saved.mods] })
    try {
      const { mods } = this.saved[gameId]!
      await this.converge(gameId, root, how === 'delete' ? mods.filter((one) => one.id !== mod.id) : mods.map((one) => (one.id === mod.id ? { ...one, on: false } : one)))
    } catch (error) {
      await undo()
      if (error instanceof Ask) throw new CannotChange('Something is changing the files of this mod right now. Try again.')
      throw error
    }
    if (how === 'off') return { ok: true, note: `${mod.name} is off. The app keeps its files until you turn it on again.` }
    return this.binKept(vault, mod)
  }

  /** One whose files the app has now. */
  private async changeKept(gameId: string, root: string, mod: SavedMod, how: 'off' | 'on' | 'delete' | 'takeOver'): Promise<ModAnswer> {
    const saved = this.saved[gameId]!
    const vault = this.vaultOf(saved)
    const others = saved.mods.filter((one) => one !== mod)
    if (how === 'takeOver') {
      const { foreign: _, ...rest } = mod
      await this.save(gameId, { ...saved, mods: [...others, logged(rest, this.now(), 'takenOver')] })
      return { ok: true, note: `${mod.name} is now one of your mods, and is off.` }
    }
    if (how === 'delete') {
      await this.converge(gameId, root, others)
      return this.binKept(vault, mod)
    }
    if (how === 'off') {
      if (mod.on) await this.converge(gameId, root, saved.mods.map((one) => (one === mod ? { ...mod, on: false } : one)))
      return { ok: true, note: `${mod.name} is off.` }
    }
    const taken = winners(others)
    const winner = mod.files.map(({ path }) => taken.get(keyOf(path))).find(Boolean)
    if (winner) throw new CannotChange(`${others.find(({ id }) => id === winner.mod)!.name} has some of the same files and is on. Turn it off first, or take this mod over, so that you can choose which one wins.`)
    for (const { path } of mod.files) {
      await checkWay(root, path)
      if (await lstat(win32.join(root, path)).then(() => true, () => false)) throw new CannotChange(`“${path}” is in the game again, so this mod was put there once more. Delete the copy that is off here.`)
    }
    await this.converge(gameId, root, saved.mods.map((one) => (one === mod ? { ...mod, on: true } : one)))
    // Its files are back where they were, and the app has nothing more to do with them.
    const now = this.saved[gameId]!
    const mine = new Set(now.placed.filter((one) => one.mod !== mod.id).flatMap(({ path }) => foldersOf(path)).map(keyOf))
    await this.save(gameId, { ...now, mods: now.mods.filter(({ id }) => id !== mod.id), placed: now.placed.filter((one) => one.mod !== mod.id), folders: now.folders.filter((folder) => mine.has(keyOf(folder))) })
    await rm(win32.join(vault, mod.folder), { recursive: true, force: true }).catch(() => undefined)
    return { ok: true, note: `${mod.name} is on again.` }
  }

  private async binKept(vault: string, mod: SavedMod): Promise<ModAnswer> {
    const isBinned = await this.options.bin(win32.join(vault, mod.folder)).then(() => true, () => false)
    return { ok: true, note: `${mod.name} is out of the game. ${isBinned ? 'Its files are in the Recycle Bin.' : 'Its files could not go to the Recycle Bin, so they are still in the app’s folder, under Kept files.'}` }
  }

  private async removeEmpties(gameId: string): Promise<ModAnswer> {
    const { root } = await this.ready(gameId, true)
    if ((await this.judge(gameId)).manager) throw new CannotChange('Another mod manager looks after the folders of this game.')
    const places = modFolders(await readFolders(root))
    const empty = await emptyIn(root, places)
    // Windows removes a folder in this way only while there is nothing in it.
    await removeEmpty(root, empty)
    const left = (await emptyIn(root, places)).length
    return { ok: true, note: left === 0 ? 'The empty folders are gone.' : `${empty.length - left} of ${empty.length} empty folders are gone. Windows did not let the app remove the rest.` }
  }

  /** The game is gone, and so are its files. Its mods and the kept files go to the Recycle Bin. */
  private async forget(gameId: string, saved: SavedGame): Promise<Result> {
    if (this.game(gameId)?.installed) return fail('This game is installed. Turn its mods off or remove them one by one.')
    if ((await this.rootOf(gameId)).block?.why === 'unplugged') return fail(blockText({ why: 'unplugged' }).join('. '))
    if (saved.placed.length > 0 && (await lstat(saved.root).then(() => true, () => false))) return fail('Files of these mods are still in the old folder of the game. Turn the mods off first.')
    const vault = this.vaultOf(saved)
    if (await lstat(vault).then(() => true, () => false)) {
      try {
        await this.options.bin(vault)
      } catch {
        return fail('Windows could not put the mods in the Recycle Bin, so nothing was removed.')
      }
    }
    await this.save(gameId, undefined)
    if (this.open?.gameId === gameId) this.open = undefined
    return { ok: true, note: `The mods of ${saved.title} are in the Recycle Bin.` }
  }

  // An archive that was picked

  private pickedBy(token: string): Picked {
    if (this.picked?.token !== token) throw new CannotChange('Choose the archive again.')
    return this.picked
  }

  private async dropPicked(): Promise<void> {
    const { picked } = this
    this.picked = undefined
    if (picked) await rm(picked.work, { recursive: true, force: true }).catch(() => undefined)
  }

  private intoOf({ suggestion }: Picked, place: string): string {
    const found = suggestion.places.find(({ id }) => id === place)
    if (!found) throw new CannotChange('Choose the folder again.')
    return found.into
  }

  /** Each file and where it goes, from the folder of the game. */
  private targetsOf({ files, outer }: Picked, into: string, strip: boolean): [Chosen, string][] {
    return files.map((file) => {
      const checked = checkPath(win32.join(into, withoutOuter(file.path, strip ? outer : undefined)))
      if ('problem' in checked) throw new BadArchive(checked.problem)
      return [file, checked.path]
    })
  }

  /** What the page has to know about an archive. */
  private async describe(picked: Picked): Promise<PickedMod> {
    const { token, file, name, files, all, outer, suggestion, updates, from, installer } = picked
    const paths = files.map(({ path }) => path)
    const old = updates && this.saved[picked.gameId]?.mods.find(({ id }) => id === updates)
    const found = findInstaller(all)
    return {
      token, file, name, bytes: files.reduce((sum, { bytes }) => sum + bytes, 0),
      programs: paths.filter(isProgram),
      ...(found.config && !installer && { installer: true as const }),
      ...(installer && { fomod: { setup: installer.setup, files: installer.states } }),
      ...(found.script && { script: true as const }),
      ...(paths.some((path) => /\.(?:esp|esm|esl)$/i.test(path)) && { plugin: true as const }),
      ...(old && { updates: { name: old.name, on: old.on, ...(old.nexus?.version && { from: old.nexus.version }), ...(from?.nexus.version && { to: from.nexus.version }) } }),
      ...(outer && { outer }),
      plan: await this.planOf(picked, suggestion.place, suggestion.strip)
    }
  }

  /** How the files are that an installer asks about. A file of a mod that is off counts as inactive. */
  private async statesFor({ gameId, root, name, all }: Picked, setup: Fomod, folders: Folders): Promise<FileStates> {
    const asked = filesAsked(setup)
    if (asked.length === 0) return {}
    const everything = [setup.required, ...setup.also.map(({ files }) => files), ...setup.steps.flatMap(({ groups }) => groups.flatMap(({ options }) => options.map(({ files }) => files)))].flat()
    const targets = resolveFiles(everything, all, findInstaller(all).root).chosen.map(({ path }) => path)
    const { into } = suggest(targets, folders, name, true).places.find(({ suggested }) => suggested)!
    const saved = this.saved[gameId]
    const states: FileStates = {}
    for (const path of asked) {
      const full = win32.join(into, path)
      const isThere = await lstat(win32.join(root, full)).then((info) => info.isFile(), () => false)
      const isOff = saved?.mods.some(({ on, files }) => !on && files.some((file) => keyOf(file.path) === keyOf(full)))
      states[path.toLowerCase()] = isThere ? 'Active' : isOff ? 'Inactive' : ('Missing' satisfies FileState)
    }
    return states
  }

  private async planOf(picked: Picked, place: string, strip: boolean): Promise<ModPlan> {
    const saved = this.saved[picked.gameId]
    const placed = new Set(saved?.placed.map(({ path }) => keyOf(path)))
    const targets = this.targetsOf(picked, this.intoOf(picked, place), strip).map(([, path]) => path)
    const replaced = new Set<string>()
    for (const path of targets) {
      await checkWay(picked.root, path)
      const info = await lstat(win32.join(picked.root, path)).catch(() => undefined)
      if (info?.isDirectory()) throw new CannotChange(`“${path}” is a folder in the game, and the mod has a file of that name. Choose another folder.`)
      if (info && !placed.has(keyOf(path))) replaced.add(path)
    }
    const keys = new Set(targets.map(keyOf))
    const shares = (saved?.mods ?? []).filter(({ id }) => id !== picked.updates).flatMap(({ name, on, files }) => {
      const count = files.filter(({ path }) => keys.has(keyOf(path))).length
      return count > 0 ? [{ name, on, files: count }] : []
    })
    const sorted = [...targets.filter((path) => replaced.has(path)), ...targets.filter((path) => !replaced.has(path))]
    return {
      places: picked.suggestion.places, place, strip: strip && picked.outer !== undefined,
      files: sorted.slice(0, MOST_SHOWN).map((path) => ({ path, ...(replaced.has(path) && { replaces: true as const }) })),
      total: targets.length, replaces: replaced.size, shares
    }
  }

  /** The page does not need to hear about every single file. */
  private tell(): void {
    if (this.now() - this.toldAt < TELL_EVERY_MS) return
    this.toldAt = this.now()
    this.options.onChange()
  }
}

/** Those that the user added, without the ones that the app only keeps for somebody else. */
const ownOf = (game: SavedGame | undefined): SavedMod[] => game?.mods.filter(({ foreign }) => !foreign) ?? []
const countOn = (game: SavedGame | undefined): number => ownOf(game).filter(({ on }) => on).length
const sizeOf = ({ files }: SavedVersion): number => files.reduce((sum, { bytes }) => sum + bytes, 0)
/** Adding turns a mod on right away, which is no news of its own. */
const isNew = ({ log }: SavedMod, at: number): boolean => log?.at(-1)?.what === 'added' && at - log.at(-1)!.at < 60_000
const lost = (): CannotChange => new CannotChange('This list is not up to date. Try again.')
const MOST_IN_TREE = 10_000
/** Always the same for a name, so that a new category has one at once. */
const colourFor = (name: string): CategoryColour => CATEGORY_COLOURS[1 + (parseInt(idOf(name).slice(0, 6), 16) % (CATEGORY_COLOURS.length - 1))]!

type FileChange = Extract<ModChange, { do: 'order' | 'win' | 'useSet' | 'allOff' | 'undo' | 'goBack' | 'repair' }>
type WordChange = Exclude<ModChange, FileChange | { do: 'forget' | 'found' | 'tidy' | 'switch' | 'remove' }>

/** Suggests the folder that the mod is in already. */
function placeAs(suggestion: Suggestion, into: string): void {
  const id = idOf(into)
  if (id === suggestion.place) return
  suggestion.places = [...suggestion.places.filter((one) => one.id !== id).map(({ suggested: _, ...one }) => one), { id, into, suggested: true }]
  suggestion.place = id
}

async function md5Of(path: string): Promise<string> {
  const hash = createHash('md5')
  for await (const part of createReadStream(path, { highWaterMark: 1024 * 1024 })) hash.update(part as Buffer)
  return hash.digest('hex')
}

const wordsOf = (error: unknown): string => (error instanceof CannotChange ? error.message : `That did not work. ${describeError(error)}`)

/** What the user wants to have, from what there is. `words`: what it was, for changes that can be taken back. `before`: what was on and in which order. */
function nextMods(saved: SavedGame, change: FileChange, before: { id: string; on: boolean }[] | undefined, now: number): { mods: SavedMod[]; words?: string; note?: string } {
  const own = ownOf(saved)
  const foreign = saved.mods.filter((mod) => mod.foreign)
  const all = (mods: SavedMod[], words?: string, note?: string) => ({ mods: [...foreign, ...mods], ...(words && { words }), ...(note && { note }) })
  /** In the order of a list. Those that it does not have stay at the end. */
  const inOrder = (list: { id: string }[], mods: SavedMod[]): SavedMod[] => {
    const places = new Map(list.map(({ id }, at) => [id, at]))
    return mods.toSorted((a, b) => (places.get(a.id) ?? Infinity) - (places.get(b.id) ?? Infinity) || 0)
  }
  switch (change.do) {
    case 'goBack': {
      if (!own.some(({ id, before: last }) => id === change.id && last)) throw lost()
      return all(own.map((mod) => (mod.id === change.id ? logged(withVersion(mod, versionOf(mod.before!)), now, 'wentBack') : mod)))
    }
    case 'order': {
      const next = change.ids.map((id) => own.find((mod) => mod.id === id))
      if (next.length !== own.length || new Set(change.ids).size !== own.length || !next.every((mod) => mod !== undefined)) throw lost()
      return all(next, 'the new order')
    }
    case 'win': {
      const next = letWin(own, change.winner, change.loser)
      if (!next) throw lost()
      const [first, ...rest] = next.also
      return all(next.mods, 'the new order', first && `Because of that, ${first}${rest.length > 0 ? `, and ${rest.length} more changed` : ''}.`)
    }
    case 'allOff':
      return all(own.map((mod) => ({ ...mod, on: false })), 'all off')
    case 'repair':
      return all(own)
    case 'undo': {
      if (!before) throw new CannotChange('There is nothing to take back any more.')
      const was = new Map(before.map(({ id, on }) => [id, on]))
      return all(inOrder(before, own.map((mod) => ({ ...mod, on: was.get(mod.id) ?? mod.on }))), 'Undo')
    }
    case 'useSet': {
      const set = saved.sets.find(({ id }) => id === change.id)
      if (!set) throw lost()
      const on = new Map(set.mods.map((one) => [one.id, one.on]))
      return all(inOrder(set.mods, own.map((mod) => ({ ...mod, on: on.get(mod.id) ?? false }))), `the set ${set.name}`)
    }
  }
}
