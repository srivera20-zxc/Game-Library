import { createHash } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { win32 } from 'node:path'
import { typesOf, type OwnSystem, type SystemId } from '../../shared/emulators'
import { unpackArchive } from '../mods/archive'
import { BadArchive } from '../mods/limits'
import { isSafePath } from '../mods/names'
import { asCount, asObject } from '../providers/system'

/** Unpacks archived games into the app's own folder, for emulators that do not read archives. The archive stays as it is. */

interface Stamp {
  /** Size and time of the archive. */
  of: string
  files: { path: string; bytes: number }[]
  usedAt: number
}

const STAMP = 'unpacked.json'
const KEEP = 5
const SPARE_BYTES = 1024 ** 3

function parseStamp(raw: unknown): Stamp | undefined {
  const { of, files, usedAt } = asObject(raw)
  const list = Array.isArray(files) ? files.map(asObject) : []
  return typeof of === 'string' && asCount(usedAt) !== undefined && list.every(({ path, bytes }) => isSafePath(path) && asCount(bytes) !== undefined) ? (raw as Stamp) : undefined
}

export class Unpacked {
  constructor(private readonly folder: string) {}

  /** The file to play, from an archive. Throws BadArchive with words for the user. */
  async open(gameId: string, archive: string, system: SystemId, systems: readonly OwnSystem[]): Promise<string> {
    const info = await lstat(archive)
    const of = `${info.size} ${Math.round(info.mtimeMs)}`
    const home = win32.join(this.folder, createHash('sha256').update(gameId).digest('hex').slice(0, 16))
    let stamp = await this.stampOf(home)
    const isThere = async (): Promise<boolean> => !!stamp && stamp.of === of && (await Promise.all(stamp.files.map(({ path, bytes }) => lstat(win32.join(home, path)).then((one) => one.size === bytes, () => false)))).every(Boolean)
    if (!(await isThere())) {
      const { bavail, bsize } = await mkdir(this.folder, { recursive: true }).then(() => statfs(this.folder))
      if (bavail * bsize < info.size * 3 + SPARE_BYTES) throw new BadArchive('There is not enough free space to unpack this game. The app unpacks to the drive with your Windows account.')
      const work = win32.join(this.folder, `new-${process.pid}-${Date.now()}`)
      try {
        const { folder, files } = await unpackArchive(archive, work)
        stamp = { of, files: files.map(({ path, bytes }) => ({ path, bytes })), usedAt: 0 }
        // Emulators can put saves next to a game, so what else is there stays.
        for (const { path } of files) {
          await mkdir(win32.dirname(win32.join(home, path)), { recursive: true })
          await rename(win32.join(folder, path), win32.join(home, path))
        }
      } finally {
        await rm(work, { recursive: true, force: true }).catch(() => undefined)
      }
    }
    const types = typesOf(system, systems)
    const rank = (path: string): number => types.indexOf(win32.extname(path).slice(1).toLowerCase())
    const [game] = stamp!.files.filter(({ path }) => rank(path) >= 0).sort((a, b) => rank(a.path) - rank(b.path) || (rank(a.path) > 0 ? b.bytes - a.bytes : 0) || a.path.localeCompare(b.path))
    if (!game) throw new BadArchive('There is no game for this system in the archive.')
    await writeFile(win32.join(home, STAMP), JSON.stringify({ ...stamp!, usedAt: Date.now() } satisfies Stamp))
    await this.clear(KEEP)
    return win32.join(home, game.path)
  }

  async size(): Promise<number> {
    const all = await this.all()
    return all.reduce((sum, { stamp }) => sum + stamp.files.reduce((bytes, file) => bytes + file.bytes, 0), 0)
  }

  /** Deletes what was unpacked, but nothing that something else has added or changed. Gives how many games have such files. */
  async clear(keep = 0): Promise<number> {
    let left = 0
    const old = (await this.all()).sort((a, b) => b.stamp.usedAt - a.stamp.usedAt).slice(keep)
    for (const { home, stamp } of old) {
      for (const { path, bytes } of stamp.files) {
        const file = win32.join(home, path)
        const info = await lstat(file).catch(() => undefined)
        if (info?.isFile() && info.size === bytes) await rm(file, { force: true }).catch(() => undefined)
      }
      const others = (await readdir(home, { recursive: true, withFileTypes: true }).catch(() => [])).filter((one) => !one.isDirectory() && one.name !== STAMP)
      if (others.length > 0) left++
      else await rm(home, { recursive: true, force: true }).catch(() => undefined)
    }
    return left
  }

  private async all(): Promise<{ home: string; stamp: Stamp }[]> {
    const names = (await readdir(this.folder).catch(() => [])).filter((name) => /^[0-9a-f]{16}$/.test(name))
    const all = await Promise.all(names.map(async (name) => ({ home: win32.join(this.folder, name), stamp: await this.stampOf(win32.join(this.folder, name)) })))
    return all.flatMap(({ home, stamp }) => (stamp ? [{ home, stamp }] : []))
  }

  private async stampOf(home: string): Promise<Stamp | undefined> {
    try {
      return parseStamp(JSON.parse(await readFile(win32.join(home, STAMP), 'utf8')))
    } catch {
      return undefined
    }
  }
}
