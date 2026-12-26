import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import type { Settings } from '../shared/types'
import { STARTUP_FLAG, TrayWindow } from './tray'

function setUp(settings: Partial<Settings> = {}, maximised = false) {
  const calls: string[] = []
  let minimised = false
  const call = (name: string) => () => void calls.push(name)
  const window = Object.assign(new EventEmitter(), {
    show: call('show'), hide: call('hide'), focus: call('focus'), maximize: call('maximize'),
    restore: () => { minimised = false; calls.push('restore') },
    isDestroyed: () => false,
    isMinimized: () => minimised
  })
  const tray = new TrayWindow(window as never, () => settings, maximised)
  const close = () => {
    const event = { preventDefault: vi.fn() }
    window.emit('close', event)
    return event.preventDefault.mock.calls.length > 0 ? 'stays' : 'closes'
  }
  return { tray, window, calls, settings, close, minimise: () => { minimised = true; window.emit('minimize') } }
}

it('shows the window at a normal start, and maximises it only the first time', () => {
  const { tray, calls } = setUp({}, true)
  tray.ready(['app.exe'])
  tray.reveal()
  expect(calls).toEqual(['maximize', 'show', 'focus', 'show', 'focus'])
})

it('stays in the tray when Windows starts it, unless that is turned off', () => {
  const quiet = setUp({}, true)
  quiet.tray.ready(['app.exe', STARTUP_FLAG])
  expect(quiet.calls).toEqual([])
  quiet.tray.reveal()
  expect(quiet.calls).toEqual(['maximize', 'show', 'focus'])
  const loud = setUp({ startInTray: false })
  loud.tray.ready(['app.exe', STARTUP_FLAG])
  expect(loud.calls).toEqual(['show', 'focus'])
})

it('keeps running when the window closes, and follows a change of the setting', () => {
  const { calls, settings, close } = setUp()
  expect(close()).toBe('stays')
  expect(calls).toEqual(['hide'])
  settings.closeToTray = false
  expect(close()).toBe('closes')
})

it.each(['query-session-end', 'session-end', 'quit'])('really closes after %s', (reason) => {
  const { tray, window, close } = setUp()
  if (reason === 'quit') tray.quit()
  else window.emit(reason)
  expect(close()).toBe('closes')
})

it('minimises to the tray only when asked to, and comes back from there', () => {
  const normal = setUp()
  normal.minimise()
  expect(normal.calls).toEqual([])
  const { tray, calls, minimise } = setUp({ minimiseToTray: true })
  minimise()
  tray.reveal()
  expect(calls).toEqual(['hide', 'restore', 'show', 'focus'])
})
