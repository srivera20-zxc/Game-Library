import { execFile } from 'node:child_process'
import { win32 } from 'node:path'
import { promisify } from 'node:util'
import type { Game, Result } from '../shared/types'
import { belongsTo, findGameFiles, type GameFiles } from './hdr/game-files'
import type { Helper } from './hdr/helper'

export interface CloseOptions {
  openHelper(): Helper
  /** `ask` is what the X of a window does, and gives how many windows were asked. `end` is what Task Manager does. */
  send(how: 'ask' | 'end', pids: number[]): Promise<number>
  findFiles?(game: Pick<Game, 'store' | 'installPath' | 'launch'>): Promise<GameFiles>
}

const LOOK_EVERY_MS = 500
const LIMIT_MS = 8_000
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** Closes the programs that run from the game's own folder, and no others. `force`: without asking the game. Never rejects. */
export async function closeGame(game: Game, force: boolean, { openHelper, send, findFiles = findGameFiles }: CloseOptions): Promise<Result> {
  const helper = openHelper()
  try {
    const files = await findFiles(game)
    if (files.folders.length === 0 && !files.package && !files.pid) return { ok: false, error: `The app cannot tell which program ${game.title} is. Close it in the game itself.` }
    const open = async (): Promise<number[]> => (await helper.processes()).filter((one) => (one.path !== undefined || files.pid !== undefined) && belongsTo(files, one)).map(({ pid }) => pid)
    const pids = await open()
    if (pids.length === 0) return { ok: true }
    const asked = await send(force ? 'end' : 'ask', pids)
    if (asked === 0) return { ok: false, error: force ? `Windows did not let the app close ${game.title}. Close it in the game itself.` : `${game.title} has no window that can be asked to close.` }
    for (let waited = 0; waited < LIMIT_MS; waited += LOOK_EVERY_MS) {
      await wait(LOOK_EVERY_MS)
      if ((await open()).length === 0) return { ok: true }
    }
    return { ok: false, error: force ? `${game.title} is still open.` : `${game.title} is still open. It may be saving, or asking you something.` }
  } catch {
    return { ok: false, error: `The app could not close ${game.title}. Close it in the game itself.` }
  } finally {
    helper.close()
  }
}

/** `folder`: where the helper is. See native/overlay-helper/Close.cs. */
export const sendClose = (folder: string): CloseOptions['send'] => async (how, pids) => {
  const { stdout } = await promisify(execFile)(win32.join(folder, 'overlay-helper.exe'), [`--${how}`, ...pids.map(String)], { windowsHide: true, timeout: 5000, encoding: 'utf8' })
  return Number(/^closed (\d+)/m.exec(stdout)?.[1] ?? 0)
}
