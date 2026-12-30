import { spawn } from 'node:child_process'
import { readdir, readFile, rename, stat, truncate, utimes, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import { PART } from '../mods/files'
import { checkBackup } from './backup'
import { emptySaves } from './record'
import { Saves } from './saves'
import { ID, SAVES, setUp, sweep } from './testing'

/** Every call to the disk goes through here, so that a test can end the app at any of them. */
const disk = vi.hoisted(() => ({ on: false, calls: 0, failAt: Infinity, dies: false, cut: '', away: '', free: undefined as number | undefined }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  const cut = (name: string): void => {
    if (!disk.on) return
    if (++disk.calls === disk.failAt) disk.cut = name
    if (disk.calls === disk.failAt || (disk.dies && disk.calls > disk.failAt)) throw Object.assign(new Error('EIO: cut'), { code: 'EIO' })
  }
  const watched = <T extends object>(all: T): T => new Proxy(all, { get: (target, name) => {
    const one = Reflect.get(target, name)
    if (typeof one !== 'function' || name === 'constructor') return one
    return async (...args: unknown[]) => {
      // A dead app leaves its files open, and Windows closes them.
      if (name === 'close') return one.apply(target, args)
      cut(String(name))
      const result = await one.apply(target, args)
      if (name === 'open') return watched(result)
      if (name === 'lstat' && args[0] === disk.away) result.blocks = 0
      if (name === 'statfs' && disk.free !== undefined) return { bsize: 1, bavail: disk.free }
      return result
    }
  } })
  return { ...real, ...Object.fromEntries((['lstat', 'mkdir', 'open', 'readdir', 'realpath', 'rename', 'rm', 'stat', 'statfs'] as const).map((name) => [name, watched(real)[name]])) }
})
beforeEach(() => void Object.assign(disk, { on: false, calls: 0, failAt: Infinity, dies: false, away: '', free: undefined }))

const CONTENT = { [`${SAVES}/one.sav`]: 'one'.repeat(2000), [`${SAVES}/slots/two.sav`]: 'two', [`${SAVES}/empty.sav`]: '' }
const inFolder = async (path: string) => (await readdir(dirname(path))).sort()
/** Another copy of the app, or this one after a restart that lost what it knew. */
const elsewhere = async (options: Parameters<typeof Saves.open>[0]) => {
  const other = await Saves.open({ ...options, file: { load: async () => emptySaves(), save: async () => {} } })
  await other.check(ID)
  return other
}

it('changes, removes and adds a note in the file, and nothing else', async () => {
  const { saves, options, backUp, fileOf, world, restore, write, text } = await setUp(CONTENT)
  const id = await backUp('before')
  await saves.change({ do: 'pin', backup: id, on: true })
  const path = await fileOf(id)
  const [first, before] = [await checkBackup(path), saves.state.backups]
  for (const note of ['before the last boss, “ünï”', undefined, 'x'.repeat(200)]) {
    expect(await saves.change({ do: 'note', backup: id, ...(note && { note }) })).toEqual({ ok: true })
    expect(await inFolder(path)).toEqual([basename(path)])
    const { note: _, ...others } = before[0]!
    expect(saves.state.backups).toEqual([{ ...others, bytes: expect.any(Number), ...(note && { note }) }])
    const { note: _old, ...content } = first
    expect(await checkBackup(path)).toEqual({ ...content, ...(note && { note }) })
    expect((await elsewhere(options)).state.backups).toEqual(saves.state.backups)
    expect(world.saved.heads[id]?.note).toBe(note)
  }
  // The same words again write nothing.
  const { mtimeMs } = await stat(path)
  await saves.change({ do: 'note', backup: id, note: 'x'.repeat(200) })
  expect((await stat(path)).mtimeMs).toBe(mtimeMs)
  await write('one.sav', 'later')
  expect(await restore(id)).toMatchObject({ ok: true })
  expect(await text('one.sav')).toBe(CONTENT[`${SAVES}/one.sav`])
})

it('makes no new backup because of a note', async () => {
  const { saves, game, open, world } = await setUp(CONTENT)
  await sweep(saves)
  const { id } = saves.state.backups[0]!
  await saves.change({ do: 'note', backup: id, note: 'mine' })
  expect(game().changed).toBeUndefined()
  saves.follow([ID], true)
  saves.follow([], false)
  await sweep(saves)
  expect(saves.state.backups).toMatchObject([{ id, note: 'mine' }])
  // Also after a restart, and when the app lost what it knew about the file.
  world.saved = { ...world.saved, heads: {} }
  const again = await open()
  again.follow([ID], true)
  again.follow([], false)
  await sweep(again)
  expect(again.state.backups).toMatchObject([{ id, note: 'mine' }])
})

it('keeps the backup whole when any step fails, or the app ends there', { timeout: 30_000 }, async () => {
  const { saves, options, backUp, fileOf, world } = await setUp(CONTENT)
  const id = await backUp('old')
  const path = await fileOf(id)
  const good = await readFile(path)
  const whole = await checkBackup(path)
  const seen = { failed: 0, left: 0, swapped: [] as string[] }
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  for (const dies of [false, true]) {
    for (let failAt = 1; ; failAt++) {
      await writeFile(path, good)
      await saves.check(ID)
      expect(saves.state.backups).toMatchObject([{ id, note: 'old' }])
      Object.assign(disk, { on: true, calls: 0, failAt, dies, cut: 'nothing' })
      const result = await saves.change({ do: 'note', backup: id, note: 'new' })
      const isOver = disk.calls < failAt
      disk.on = false
      const bytes = await readFile(path)
      if (!result.ok) {
        seen.failed++
        expect(bytes.equals(good)).toBe(true)
        expect(saves.state.backups).toMatchObject([{ id, note: 'old' }])
      } else {
        seen.swapped.push(disk.cut)
        expect(await checkBackup(path)).toEqual({ ...whole, note: 'new' })
      }
      // Only an app that ended leaves something, and the next one never lists it.
      const parts = (await inFolder(path)).filter((name) => name.endsWith(PART))
      if (!dies) expect(parts.length).toBeLessThanOrEqual(failAt === disk.calls ? 1 : 0)
      seen.left += parts.length
      for (const part of parts) await utimes(join(dirname(path), part), 1, 1)
      const next = await elsewhere(options)
      expect(next.state.backups).toMatchObject([{ id, note: result.ok ? 'new' : 'old' }])
      expect(await inFolder(path)).toEqual([basename(path)])
      if (isOver) break
    }
  }
  vi.restoreAllMocks()
  expect(seen.failed).toBeGreaterThan(40)
  expect(seen.left).toBeGreaterThan(10)
  // When Windows does not say how much space there is, that is no reason to stop.
  expect(seen.swapped).toEqual(['statfs', 'nothing', 'nothing'])
  expect(world.saved.heads[id]).toBeDefined()
})

it('leaves a file alone that another PC could still be writing, and tries again over one of its own', async () => {
  const { saves, backUp, fileOf } = await setUp(CONTENT)
  const id = await backUp()
  const path = await fileOf(id)
  const [own, other] = [path + PART, join(dirname(path), '2026-01-01 10.00.00 by hand bbbbbbbbbbbb.zip' + PART)]
  for (const part of [own, other]) await writeFile(part, 'half')
  await writeFile(join(dirname(path), 'notes.txt'), 'mine')
  await saves.check(ID)
  expect(await inFolder(path)).toHaveLength(4)
  expect(await saves.change({ do: 'note', backup: id, note: 'new' })).toEqual({ ok: true })
  expect(await inFolder(path)).toEqual([basename(other), basename(path), 'notes.txt'].sort())
  await utimes(other, 1, 1)
  await saves.check(ID)
  expect(await inFolder(path)).toEqual([basename(path), 'notes.txt'].sort())
  expect(saves.state.backups).toHaveLength(1)
})

it('changes no note while a game is open, or when one opens meanwhile', async () => {
  const { saves, backUp, fileOf, world, options } = await setUp({ ...CONTENT, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${SAVES}/more${i}.sav`, String(i)])) })
  const id = await backUp('old')
  const path = await fileOf(id)
  const good = await readFile(path)
  world.open = true
  expect(await saves.change({ do: 'note', backup: id, note: 'new' })).toEqual({ ok: false, error: 'A game is open. Close it first.' })
  let asked = 0
  options.gameOpen = async () => ++asked > 1
  expect(await saves.change({ do: 'note', backup: id, note: 'new' })).toMatchObject({ ok: false, error: expect.stringContaining('A game was opened') })
  expect((await readFile(path)).equals(good)).toBe(true)
  expect(await inFolder(path)).toEqual([basename(path)])
})

it('refuses when there is no space, when the file is in use, damaged or gone, and when it changes meanwhile', async () => {
  const { saves, backUp, fileOf, options } = await setUp({ ...CONTENT, ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`${SAVES}/more${i}.sav`, String(i)])) })
  const id = await backUp('old')
  const path = await fileOf(id)
  const good = await readFile(path)
  const change = () => saves.change({ do: 'note', backup: id, note: 'new' })
  const isAsBefore = async () => {
    expect((await readFile(path)).equals(good)).toBe(true)
    expect(await inFolder(path)).toEqual([basename(path)])
    expect(saves.state.backups).toMatchObject([{ id, note: 'old' }])
  }
  disk.free = 1000
  expect(await change()).toMatchObject({ ok: false, error: expect.stringContaining('not enough space') })
  await isAsBefore()
  disk.free = undefined

  // Others may read it, and nobody may replace it. This is how a virus scanner or a cloud app holds a file.
  const holder = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', "$f = [IO.File]::Open($env:HELD, 'Open', 'Read', 'Read'); 'held'; $null = [Console]::In.ReadLine(); $f.Close()"], { env: { ...process.env, HELD: path }, windowsHide: true })
  await new Promise((resolve) => holder.stdout.once('data', resolve))
  expect(await change()).toMatchObject({ ok: false, error: expect.stringContaining('Windows did not let the app change') })
  holder.stdin.end('\n')
  await new Promise((resolve) => holder.once('exit', resolve))
  await isAsBefore()

  let asked = 0
  options.gameOpen = async () => { if (++asked === 2) await utimes(path, 5, 5); return false }
  expect(await change()).toMatchObject({ ok: false, error: expect.stringContaining('Something else changed this backup') })
  await saves.check(ID)
  await isAsBefore()

  await rename(path, path + '.away')
  expect(await change()).toMatchObject({ ok: false, error: 'This backup is no longer there.' })
  await rename(path + '.away', path)
  await truncate(path, 300)
  await saves.check(ID)
  expect(await change()).toMatchObject({ ok: false, error: expect.stringContaining('damaged') })
  expect((await readFile(path)).equals(good.subarray(0, 300))).toBe(true)
}, 20_000)

it('fetches a backup from the cloud before it changes the note', async () => {
  const { backUp, fileOf, options } = await setUp(CONTENT)
  const id = await backUp('old')
  disk.away = await fileOf(id)
  const saves = await elsewhere(options)
  expect(saves.state.backups).toMatchObject([{ id, online: true }])
  expect(saves.state.backups[0]).not.toHaveProperty('note')
  // The page asks for the old words first, because only the file has them.
  expect(await saves.inside(id)).toMatchObject({ ok: true, inside: { note: 'old' } })
  expect(await saves.change({ do: 'note', backup: id, note: 'new' })).toEqual({ ok: true })
  expect(saves.state.backups).toMatchObject([{ id, note: 'new' }])
  expect(await checkBackup(disk.away)).toMatchObject({ note: 'new' })
})
