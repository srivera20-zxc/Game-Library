import { mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'
import { openStore } from '../store'
import { FolderSizes, measureFolder } from './folder-size'
import { makeFiles } from './testing'

const LATER = 60 * 60 * 1000

test('adds up every level and does not follow links out of the folder', async () => {
  const outside = await makeFiles({ 'big.bin': 'x'.repeat(5000) })
  const root = await makeFiles({ 'a.bin': '12345', 'deep/er/b.bin': '123' })
  await symlink(outside, join(root, 'junction'), 'junction')
  expect((await measureFolder(root)).bytes).toBe(8)
  expect((await measureFolder(join(root, 'junction'))).bytes).toBe(5000)
})

test('fails when a folder cannot be read', async () => {
  const root = await makeFiles({ 'a.bin': '12345' })
  await expect(measureFolder(join(root, 'gone'))).rejects.toThrow()
})

async function sizes(files: Record<string, string>) {
  const root = await makeFiles({ ...files, 'data/empty': '' })
  const onChange = vi.fn()
  const state = { ahead: LATER }
  const start = () => new FolderSizes({ cache: openStore(join(root, 'data')).xboxSizes, onChange, now: () => Date.now() + state.ahead })
  return { game: join(root, 'game'), onChange, start, state }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 100))

test('answers at once, measures in the background, and keeps the size across restarts', async () => {
  const { game, onChange, start } = await sizes({ 'game/a.bin': '12345' })
  const folders = start()
  expect(await folders.get(game, '1')).toBeUndefined()
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  expect(await folders.get(game, '1')).toBe(5)

  await writeFile(join(game, 'b.bin'), '12345')
  expect(await start().get(game, '1')).toBe(5)
  await settle()
  expect(await start().get(game, '1')).toBe(5)
  expect(onChange).toHaveBeenCalledTimes(1)
})

test('measures again when the installed version changes, showing the old size until then', async () => {
  const { game, onChange, start } = await sizes({ 'game/a.bin': '12345' })
  const folders = start()
  await folders.get(game, '1')
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  await writeFile(join(game, 'b.bin'), '12345')
  expect(await folders.get(game, '2')).toBe(5)
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
  expect(await folders.get(game, '2')).toBe(10)
})

test('measures a game that was still downloading again, but not on every scan', async () => {
  const { game, onChange, start, state } = await sizes({ 'game/a.bin': '12345' })
  state.ahead = 0
  const folders = start()
  await folders.get(game, '1')
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  // Installers can give files an old date, which must not make them look finished.
  await writeFile(join(game, 'b.bin'), '12345')
  await utimes(join(game, 'b.bin'), 1000, 1000)
  expect(await folders.get(game, '1')).toBe(5)
  await settle()
  expect(onChange).toHaveBeenCalledTimes(1)
  state.ahead = LATER
  await folders.get(game, '1')
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
  expect(await folders.get(game, '1')).toBe(10)
})

test('has no size for a folder that cannot be read, and forgets the one it had', async () => {
  const { game, onChange, start } = await sizes({ 'game/a.bin': '12345' })
  const folders = start()
  await folders.get(game, '1')
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(1))
  await rm(game, { recursive: true })
  await folders.get(game, '2')
  await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
  expect(await folders.get(game, '2')).toBeUndefined()
  await mkdir(game)
})
