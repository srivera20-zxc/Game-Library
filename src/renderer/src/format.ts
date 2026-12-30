import { isNeverPlayed, type Players } from '../../shared/collections'
import type { Game, PlayMode, StoreId, StoreStatus, GameLength, LengthChoice, VrChoice, VrSupport } from '../../shared/types'

export const NOT_AVAILABLE = 'Not available'

interface StoreText {
  name: string
  launcher: string
  /** What the main process opens for each action. Xbox games are handled by Windows. */
  installs: string
  uninstalls: string
}
export const STORES: Record<StoreId, StoreText> = {
  steam: { name: 'Steam', launcher: 'Steam', installs: 'Steam', uninstalls: 'Steam' },
  epic: { name: 'Epic', launcher: 'the Epic Games Launcher', installs: 'the Epic Games Launcher', uninstalls: 'the Epic Games Launcher' },
  xbox: { name: 'Xbox', launcher: 'the Xbox app', installs: 'the Microsoft Store', uninstalls: 'Windows settings' },
  gog: { name: 'GOG', launcher: 'GOG Galaxy', installs: 'GOG Galaxy or the GOG website', uninstalls: 'Windows settings' },
  ubisoft: { name: 'Ubisoft', launcher: 'Ubisoft Connect', installs: 'Ubisoft Connect', uninstalls: 'Windows settings' },
  ea: { name: 'EA', launcher: 'the EA app', installs: 'the EA app', uninstalls: 'Windows settings' },
  battlenet: { name: 'Battle.net', launcher: 'Battle.net', installs: 'Battle.net', uninstalls: 'Windows settings' },
  // The app offers neither for these two.
  other: { name: 'Added by you', launcher: 'the program', installs: 'the program', uninstalls: 'Windows settings' },
  emulator: { name: 'Emulators', launcher: 'the emulator', installs: 'the emulator', uninstalls: 'Windows settings' }
}
export const capitalise = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)
export const STORE_IDS: StoreId[] = ['steam', 'epic', 'xbox', 'gog', 'ubisoft', 'ea', 'battlenet', 'other', 'emulator']

export const storeLabel = (game: Pick<Game, 'store' | 'access' | 'system'>): string =>
  game.access === 'gamepass' ? 'Game Pass' : (game.system ?? STORES[game.store].name)

export const PLAYERS_TEXT: Record<Players, string> = {
  single: 'Single-player',
  singleOnly: 'Single-player only',
  multiplayer: 'Multiplayer',
  coop: 'Co-op',
  couch: 'Couch play'
}

export const VR_TEXT: Record<VrChoice, string> = { vr: 'VR', only: 'VR only', none: 'Not VR' }

/** For the details of one game. */
export const VR_DETAILS: Record<VrSupport, string> = { none: 'No', supported: 'Optional', only: 'Needs a headset' }

export const LENGTHS_TEXT: Record<LengthChoice, string> = {
  short: 'Up to 5 hours',
  medium: '5 to 15 hours',
  long: '15 to 40 hours',
  huge: '40 hours or more'
}

export function formatModes(modes: PlayMode[]): string {
  return modes.every((mode) => mode === 'single') ? PLAYERS_TEXT.singleOnly : modes.map((mode) => PLAYERS_TEXT[mode]).join(', ')
}

const plural = (n: number, unit: string) => `${n.toLocaleString('en')} ${unit}${n === 1 ? '' : 's'}`
/** For example "Horror, Stealth and Action". */
export const listed = (items: string[], word: 'and' | 'or'): string =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1)}`

export const gameCount = (n: number): string => plural(n, 'game')
export const modCount = (n: number): string => plural(n, 'mod')
export const itemCount = (n: number): string => plural(n, 'item')

export function formatPlaytime(minutes: number | undefined): string {
  if (minutes === undefined) return NOT_AVAILABLE
  if (minutes <= 0) return 'Not played'
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`
  const hours = minutes / 60
  return plural(hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours), 'hour')
}

/** Whole hours, because the figure is a rough one. */
export function formatLength({ low, high }: GameLength): string {
  const [from, to] = [Math.round(low / 60), Math.round(high / 60)]
  if (to === 0) return 'Less than 1 hour'
  if (from === 0) return `Up to ${plural(to, 'hour')}`
  return from === to ? `About ${plural(to, 'hour')}` : `${from.toLocaleString('en')} to ${plural(to, 'hour')}`
}

export function formatSize(bytes: number | undefined): string {
  if (bytes === undefined) return NOT_AVAILABLE
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(gb < 10 ? 1 : 0)} GB`
  return `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`
}

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)

/** For example `26 Dec 2026`. */
export const formatDate = (at: string | number): string => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

/** For a day without a time, which is the same one everywhere. */
export const formatReleased = (day: string): string => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export function formatDay(iso: string | undefined, now: number): string {
  const time = Date.parse(iso ?? '')
  if (Number.isNaN(time)) return NOT_AVAILABLE
  const days = Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000)
  if (days <= 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 30) return `${days} days ago`
  return formatDate(time)
}

export function formatLastPlayed(game: Pick<Game, 'lastPlayedAt' | 'playtimeMinutes' | 'neverPlayed'>, now: number): string {
  if (isNeverPlayed(game)) return 'Never'
  return formatDay(game.lastPlayedAt, now)
}

export function formatSince(iso: string | undefined, now: number): string {
  const time = Date.parse(iso ?? '')
  if (Number.isNaN(time)) return 'Never'
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 24 * 60) return `${plural(Math.floor(minutes / 60), 'hour')} ago`
  return formatDay(iso, now)
}

export function connectionLabel(status: StoreStatus): string {
  switch (status.connection) {
    case 'connected':
      return status.accountName ? `Connected as ${status.accountName}` : 'Connected'
    case 'expired':
      return 'Key not accepted'
    case 'disconnected':
      return 'Not connected'
    case 'not-required':
      return 'No sign-in needed'
  }
}

/** A stable hue so a game without a cover keeps the same colour. */
export function hueFor(id: string): number {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) | 0
  return Math.abs(hash) % 360
}
