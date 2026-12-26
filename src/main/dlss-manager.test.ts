import { expect, it, vi } from 'vitest'
import { DlssManager } from './dlss-manager'

const EXE = 'D:\\Apps\\DLSS\\DLSS 5 MANAGER.exe'

async function setUp({ folder = 'D:\\Apps\\DLSS\\', running = false, window = 'shown', there = [EXE] }: { folder?: string; running?: boolean; window?: string; there?: string[] } = {}) {
  const start = vi.fn(async (_path: string) => undefined)
  const run = vi.fn(async (file: string, _args: string[]) => {
    if (file === 'reg.exe') {
      if (!folder) throw Object.assign(new Error(), { code: 1 })
      return `\r\n    InstallLocation    REG_SZ    ${folder}\r\n`
    }
    if (file === 'tasklist.exe') return running ? '"DLSS 5 MANAGER.exe","4711","Console","1","90,000 K"\r\n' : 'INFO: No tasks are running which match the specified criteria.\r\n'
    return `${window}\r\n`
  })
  const manager = await DlssManager.open({ run, start, exists: (path) => there.includes(path), localAppData: 'C:\\Local' })
  return { manager, start, run }
}

it('starts it from the folder where it was installed', async () => {
  const { manager, start } = await setUp()
  expect(manager.installed).toBe(true)
  expect(await manager.show()).toEqual({ ok: true })
  expect(start.mock.calls).toEqual([[EXE]])
})

it('looks in the usual folder when Windows has no entry', async () => {
  const usual = 'C:\\Local\\Programs\\DLSS 5 MANAGER\\DLSS 5 MANAGER.exe'
  const { manager, start } = await setUp({ folder: '', there: [usual] })
  await manager.show()
  expect(start).toHaveBeenCalledWith(usual)
})

it('never starts a second copy, and says where to click when it is in the tray', async () => {
  const open = await setUp({ running: true })
  expect(await open.manager.show()).toEqual({ ok: true })
  expect(open.run.mock.calls.at(-1)![1].at(-1)).toContain('-Id 4711 ')
  const hidden = await setUp({ running: true, window: 'hidden' })
  expect(await hidden.manager.show()).toMatchObject({ ok: true, note: expect.stringContaining('near the clock') })
  expect(open.start).not.toHaveBeenCalled()
  expect(hidden.start).not.toHaveBeenCalled()
})

it('says so when it is not there, or does not open', async () => {
  const gone = await setUp({ there: [] })
  expect(gone.manager.installed).toBe(false)
  expect(await gone.manager.show()).toMatchObject({ ok: false })
  const { manager, start } = await setUp()
  start.mockRejectedValueOnce(new Error('No'))
  expect(await manager.show()).toEqual({ ok: false, error: 'DLSS 5 Manager could not be opened.' })
})
