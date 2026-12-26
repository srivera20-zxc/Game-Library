import type { Settings } from './types'

/**
 * The colours themselves are in src/renderer/src/themes.css. `background` repeats its `--bg`,
 * because the window needs it before the page is there. A test keeps the two the same.
 */
export const THEMES = {
  graphite: { name: 'Graphite', scheme: 'dark', background: '#121416' },
  black: { name: 'Black', scheme: 'dark', background: '#000000' },
  midnight: { name: 'Midnight', scheme: 'dark', background: '#0c1322' },
  plum: { name: 'Plum', scheme: 'dark', background: '#1a111f' },
  ember: { name: 'Ember', scheme: 'dark', background: '#1a1310' },
  light: { name: 'Light', scheme: 'light', background: '#ffffff' }
} as const satisfies Record<string, { name: string; scheme: 'dark' | 'light'; background: string }>

export type Theme = keyof typeof THEMES
/** `system`: Graphite or Light, as Windows is set. */
export type ThemeChoice = Theme | 'system'

/** `own`: the one that belongs to the theme. */
export const ACCENTS = { own: 'Theme’s own', green: 'Green', blue: 'Blue', purple: 'Purple', pink: 'Pink', orange: 'Orange', red: 'Red' } as const
export type Accent = keyof typeof ACCENTS

export const THEME_NAMES = Object.keys(THEMES) as Theme[]
export const ACCENT_NAMES = Object.keys(ACCENTS) as Accent[]

export const isThemeChoice = (value: unknown): value is ThemeChoice => value === 'system' || (THEME_NAMES as unknown[]).includes(value)
export const isAccent = (value: unknown): value is Accent => (ACCENT_NAMES as unknown[]).includes(value)

/** What the page shows. It goes on the `html` element as `data-theme` and `data-accent`. */
export interface Look {
  theme: Theme
  accent: Accent
}

export function lookFor({ theme = 'graphite', accent = 'own' }: Pick<Settings, 'theme' | 'accent'>, windowsIsDark: boolean): Look {
  return { theme: theme !== 'system' ? theme : windowsIsDark ? 'graphite' : 'light', accent }
}
