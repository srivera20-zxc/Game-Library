import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { Settings } from '../shared/types'
import { DEFAULT_SETTINGS } from './store'
import { dressPage, WindowTheme } from './theme'

it('puts the look into the real page', () => {
  const html = readFileSync(join(import.meta.dirname, '../renderer/index.html'), 'utf8')
  const page = dressPage(html, { theme: 'light', accent: 'blue' })
  expect(page).toContain('<html lang="en" data-theme="light" data-accent="blue">')
  expect(page).toContain('<meta name="color-scheme" content="light" />')
  expect(dressPage(page, { theme: 'plum', accent: 'own' })).toContain('data-theme="plum" data-accent="own"')
})

/** Behaves as Electron does: `themeSource` decides, and `system` asks Windows. */
function setUp(first: Partial<Settings>, windowsIsDark: boolean) {
  let settings: Settings = { ...DEFAULT_SETTINGS, ...first }
  let saved = () => {}
  let updated = () => {}
  let source: 'system' | 'dark' | 'light' = 'system'
  const native = {
    get themeSource() { return source },
    set themeSource(next) { source = next; updated() },
    get shouldUseDarkColors() { return source === 'system' ? windowsIsDark : source === 'dark' },
    on: vi.fn((_event: string, listener: () => void) => { updated = listener })
  }
  const theme = new WindowTheme({ native: native as never, settings: () => settings, onSettings: (listener) => { saved = listener } })
  const backgrounds: string[] = []
  theme.onBackground = (colour) => backgrounds.push(colour)
  return {
    theme, native, backgrounds,
    choose: (patch: Partial<Settings>) => { settings = { ...settings, ...patch }; saved() },
    setWindows: (dark: boolean) => { windowsIsDark = dark; updated() }
  }
}

describe('the window', () => {
  it('starts dark as before, also when Windows is light', () => {
    const { theme, native } = setUp({}, false)
    expect(native.themeSource).toBe('dark')
    expect(theme.background).toBe('#121416')
  })
  it('follows a choice in the app', () => {
    const { native, backgrounds, choose } = setUp({}, true)
    choose({ theme: 'light' })
    expect(native.themeSource).toBe('light')
    choose({ accent: 'red' })
    choose({ theme: 'ember' })
    expect(native.themeSource).toBe('dark')
    expect(backgrounds).toEqual(['#ffffff', '#1a1310'])
  })
  it('sees the real setting of Windows with Match Windows, and follows it', () => {
    const { theme, native, backgrounds, choose, setWindows } = setUp({ theme: 'black' }, false)
    choose({ theme: 'system' })
    expect(native.themeSource).toBe('system')
    expect(theme.look.theme).toBe('light')
    setWindows(true)
    expect(theme.look.theme).toBe('graphite')
    expect(backgrounds.at(-1)).toBe('#121416')
    choose({ theme: 'light' })
    setWindows(false)
    setWindows(true)
    expect(theme.look.theme).toBe('light')
  })
})
