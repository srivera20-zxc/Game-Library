import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ACCENT_NAMES, lookFor, THEME_NAMES, THEMES, type Accent, type Theme } from '../../shared/themes'

const read = (file: string) => readFileSync(join(import.meta.dirname, file), 'utf8')
const withoutComments = (css: string) => css.replace(/\/\*.*?\*\//gs, '')

const blocks = new Map(
  [...withoutComments(read('themes.css')).matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap(([, selectors, body]) => {
    const variables = Object.fromEntries(body!.split(';').map((line) => line.trim()).filter(Boolean).map((line) => line.split(/:\s*/, 2) as [string, string]))
    return selectors!.split(',').map((selector): [string, Record<string, string>] => [selector.trim(), variables])
  })
)
const colours = (theme: Theme, accent: Accent = 'own') => ({
  ...blocks.get(`[data-theme='${theme}']`),
  ...blocks.get(`[data-accent='${accent}']`),
  ...blocks.get(`[data-theme='${theme}'][data-accent='${accent}']`)
})

type Rgb = [number, number, number]
function parse(colour: string): [Rgb, alpha: number] {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(colour)
  if (hex) return [hex.slice(1).map((part) => parseInt(part, 16)) as Rgb, 1]
  const rgb = /^rgb\((\d+) (\d+) (\d+) \/ ([\d.]+)\)$/.exec(colour)
  if (rgb) return [rgb.slice(1, 4).map(Number) as Rgb, Number(rgb[4])]
  throw new Error(`Not a colour that can be checked: ${colour}`)
}
/** What is seen when `colour` lies on `under`. */
function over(colour: string, under: Rgb): Rgb {
  const [rgb, alpha] = parse(colour)
  return rgb.map((value, i) => value * alpha + under[i]! * (1 - alpha)) as Rgb
}
function hsl(hue: number, tone: string): Rgb {
  const [saturation, light] = tone.split(' ').map((part) => parseFloat(part) / 100) as [number, number]
  const reach = saturation * Math.min(light, 1 - light)
  return [0, 8, 4].map((n) => {
    const k = (n + hue / 30) % 12
    return 255 * (light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1)))
  }) as Rgb
}
function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4)) as Rgb
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: Rgb, b: Rgb): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

const EVERYWHERE = ['--well', '--bg', '--surface', '--raised', '--hover', '--float', '--menu', '--menu-hover']
/** Which colour is used on which background in styles.css. */
const TEXT: [colour: string, backgrounds: string[]][] = [
  ['--text', [...EVERYWHERE, '--pressed']],
  ['--muted', EVERYWHERE],
  ['--accent', EVERYWHERE],
  ['--danger', EVERYWHERE],
  ['--good', EVERYWHERE],
  ['--warn', EVERYWHERE],
  ['--soft', ['--surface']],
  ['--badge-text', ['--raised']],
  ['--on-accent', ['--accent', '--accent-hover']],
  ['--on-danger', ['--danger', '--danger-hover']],
  ['--pad-ink', ['--pad']],
  ['--pad-on', ['--pad-green', '--pad-red', '--pad-blue', '--pad-yellow']],
  ...['--pad-red', '--pad-blue', '--pad-green', '--pad-pink'].map((shape): [string, string[]] => [shape, ['--pad']])
]
const EDGES: typeof TEXT = [
  ['--control-line', ['--bg', '--surface', '--raised', '--float']],
  // The focus outline.
  ['--accent', EVERYWHERE],
  ['--pad-line', EVERYWHERE]
]
const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]

it('knows how to measure contrast', () => {
  expect(contrast(WHITE, BLACK)).toBeCloseTo(21)
  expect(contrast(parse('#767676')[0], WHITE)).toBeCloseTo(4.54, 2)
  expect(hsl(210, '50% 40%').map(Math.round)).toEqual([51, 102, 153])
})

describe.each(THEME_NAMES)('%s', (theme) => {
  it.each(ACCENT_NAMES)('is easy to read with the accent: %s', (accent) => {
    const set = colours(theme, accent)
    const weak: string[] = []
    const check = (what: string, least: number, a: Rgb, b: Rgb) => {
      const ratio = contrast(a, b)
      if (!(ratio >= least)) weak.push(`${what}: ${ratio.toFixed(2)}, needs ${least}`)
    }
    for (const [pairs, least] of [[TEXT, 4.5], [EDGES, 3]] as const) {
      for (const [colour, backgrounds] of pairs) for (const background of backgrounds) check(`${colour} on ${background}`, least, parse(set[colour]!)[0], parse(set[background]!)[0])
    }
    // On a cover, which can be any colour between these two.
    for (const art of [WHITE, BLACK]) {
      for (const scrim of ['--scrim', '--scrim-strong']) for (const colour of ['--text', '--accent']) check(`${colour} on ${scrim}`, 4.5, parse(set[colour]!)[0], over(set[scrim]!, art))
      const tick = over(set['--tick']!, art)
      check('--tick-line on --tick', 3, over(set['--tick-line']!, tick), tick)
    }
    for (let hue = 0; hue < 360; hue++) check(`cover title, hue ${hue}`, 4.5, hsl(hue, set['--cover-text']!), hsl(hue, set['--cover']!))
    expect(weak).toEqual([])
  })

  it('sets every variable, and matches the window behind the page', () => {
    const set = blocks.get(`[data-theme='${theme}']`)!
    expect(Object.keys(set)).toEqual(Object.keys(blocks.get(':root')!))
    expect(set['--bg']).toBe(THEMES[theme].background)
    expect(set['color-scheme']).toBe(THEMES[theme].scheme)
  })
})

it('has all accents for dark and light', () => {
  for (const accent of ACCENT_NAMES.filter((name) => name !== 'own')) {
    expect(Object.keys(blocks.get(`[data-accent='${accent}']`)!)).toEqual(['--accent', '--accent-hover', '--on-accent'])
    expect(Object.keys(blocks.get(`[data-theme='light'][data-accent='${accent}']`)!)).toEqual(['--accent', '--accent-hover', '--on-accent'])
  }
})

describe('the rest of the app', () => {
  it('takes every colour from the themes', () => {
    const components = readdirSync(join(import.meta.dirname, 'components')).filter((file) => file.endsWith('.tsx')).map((file) => `components/${file}`)
    for (const file of ['styles.css', 'shine.css', 'deals.css', 'storage.css', 'mods.css', 'nexus.css', 'modmanager.css', 'emulators.css', 'App.tsx', ...components]) {
      const fixed = withoutComments(read(file)).match(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\((?!var\(--hue)[^)]*\)/gi)
      expect(fixed, file).toBeNull()
    }
  })
  it('uses only variables that exist', () => {
    const css = read('styles.css') + read('shine.css') + read('deals.css') + read('storage.css') + read('mods.css') + read('nexus.css') + read('modmanager.css') + read('emulators.css')
    const known = new Set([...Object.keys(blocks.get(':root')!), ...[...css.matchAll(/(?:^ {2}|\{ )(--[\w-]+):/gm)].map(([, name]) => name!), '--hue', '--room', '--x', '--y'])
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map(([, name]) => name!))
    expect([...used].filter((name) => !known.has(name))).toEqual([])
  })
})

it('follows Windows only when asked, and starts as Graphite', () => {
  expect(lookFor({}, false)).toEqual({ theme: 'graphite', accent: 'own' })
  expect(lookFor({ theme: 'system', accent: 'blue' }, true)).toEqual({ theme: 'graphite', accent: 'blue' })
  expect(lookFor({ theme: 'system' }, false).theme).toBe('light')
  expect(lookFor({ theme: 'plum' }, false).theme).toBe('plum')
})
