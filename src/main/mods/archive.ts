import { execFile } from 'node:child_process'
import { copyFile, link, lstat, mkdir, open, readdir, rm, type FileHandle } from 'node:fs/promises'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import { describeError } from '../errors'
import { hashFile } from './files'
import { BadArchive, checkEntries, type Entry } from './limits'
import { keyOf } from './names'
import { listRar, nameFiles, writePlainCopy } from './rar'
import { listZip, unpackZip } from './zip'

export interface UnpackedFile {
  /** From the folder it was unpacked to. */
  path: string
  bytes: number
  hash: string
}

export const ARCHIVES = ['zip', '7z', 'rar']

const MINUTES = 60_000
const TAR = (): string => win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
const COPY = 'archive.7z'
const RAR_COPY = 'archive.rar'

/** Runs Windows' own tar.exe in the app's folder with fixed names only, so nothing from an archive is ever part of a command. */
const tar = async (folder: string, args: string[]): Promise<string> =>
  (await promisify(execFile)(TAR(), args, { cwd: folder, windowsHide: true, timeout: 20 * MINUTES, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' })).stdout

/** One line for each entry: kind and rights, links, owner, group, size, three words for the date, name. */
export function readTarList(text: string): Entry[] {
  return text.split(/\r?\n/).filter(Boolean).map((line) => {
    const [, kind, bytes, name] = /^(\S)\S*\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s(.+)$/.exec(line) ?? []
    if (!kind || !bytes || !name) throw new BadArchive('Windows could not list what is in this archive.')
    if (kind !== '-' && kind !== 'd') throw new BadArchive('The archive holds a link to another place, which the app does not unpack.')
    return { name, bytes: Number(bytes), isFolder: kind === 'd' }
  })
}

async function unpack7z(archive: string, packed: number, work: string, to: string): Promise<void> {
  const copy = win32.join(work, COPY)
  // A second name for the same file costs nothing. It works only on the same drive.
  await link(archive, copy).catch(() => copyFile(archive, copy))
  try {
    checkEntries(readTarList(await tar(work, ['-tvf', COPY])), packed)
    await tar(work, ['-xf', COPY, '-C', win32.basename(to)])
  } catch (error) {
    if (error instanceof BadArchive) throw error
    throw new BadArchive('Windows could not unpack this .7z file. Unpack it yourself, and pack it again as a .zip.')
  } finally {
    await rm(copy, { force: true })
  }
}

async function unpackRar(file: FileHandle, size: number, work: string, to: string): Promise<void> {
  const rar = await listRar(file, size)
  const paths = checkEntries(rar.entries, size)
  const plain = win32.join(work, 'plain')
  const copy = win32.join(work, RAR_COPY)
  await mkdir(plain, { recursive: true })
  try {
    await writePlainCopy(file, rar, copy)
    await tar(work, ['-xf', RAR_COPY, '-C', 'plain'])
    await nameFiles(rar.entries, paths, plain, to)
  } catch (error) {
    if (error instanceof BadArchive) throw error
    throw new BadArchive('Windows could not unpack this .rar file. Unpack it yourself, and pack it again as a .zip.')
  } finally {
    await rm(copy, { force: true })
  }
}

/** Unpacks an archive to `work` and gives what is in it. Nothing goes anywhere else. Throws BadArchive with words for the user. */
export async function unpackArchive(archive: string, work: string): Promise<{ folder: string; files: UnpackedFile[] }> {
  const kind = win32.extname(archive).slice(1).toLowerCase()
  if (!ARCHIVES.includes(kind)) {
    throw new BadArchive('Choose a .zip, .7z or .rar file.')
  }
  const to = win32.join(work, 'files')
  await mkdir(to, { recursive: true })
  const file = await open(archive, 'r').catch((error: unknown) => {
    throw new BadArchive(`The archive could not be opened. ${describeError(error)}`)
  })
  try {
    const { size } = await file.stat()
    const start = Buffer.alloc(6)
    await file.read(start, 0, 6, 0)
    if (kind === 'zip') {
      const entries = await listZip(file, size)
      await unpackZip(file, size, entries, checkEntries(entries, size), to)
    } else if (kind === 'rar') await unpackRar(file, size, work, to)
    else {
      if (start.toString('hex') !== '377abcaf271c') throw new BadArchive('This is not a .7z file, whatever its name says.')
      await unpack7z(archive, size, work, to)
    }
    return { folder: to, files: await examine(to, size) }
  } finally {
    await file.close()
  }
}

/** Looks at what is really there now, because the list of an archive can say something else. */
async function examine(root: string, packed: number): Promise<UnpackedFile[]> {
  const found: Entry[] = []
  const folders = ['']
  for (const folder of folders) {
    for (const name of await readdir(win32.join(root, folder))) {
      const path = win32.join(folder, name)
      const info = await lstat(win32.join(root, path))
      if (info.isSymbolicLink() || !(info.isFile() || info.isDirectory())) throw new BadArchive('The archive holds a link to another place, which the app does not unpack.')
      if (info.isDirectory()) folders.push(path)
      else found.push({ name: path, bytes: info.size, isFolder: false })
    }
  }
  const files: UnpackedFile[] = []
  for (const [{ bytes }, path] of checkEntries(found, packed)) files.push({ path, bytes, hash: await hashFile(win32.join(root, path)) })
  return files.sort((a, b) => (keyOf(a.path) < keyOf(b.path) ? -1 : 1))
}
