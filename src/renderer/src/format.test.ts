import { expect, it } from 'vitest'
import { formatDay, formatLastPlayed, formatLength, formatPlaytime, formatSince, formatSize } from './format'

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h)
const NOW = at(2026, 6, 15).getTime()

it('separates unknown playtime from none', () => {
  expect(formatPlaytime(undefined)).toBe('Not available')
  expect(formatPlaytime(0)).toBe('Not played')
  expect(formatPlaytime(45)).toBe('45 min')
  expect(formatPlaytime(60)).toBe('1 hour')
  expect(formatPlaytime(90)).toBe('1.5 hours')
  expect(formatPlaytime(74_040)).toBe('1,234 hours')
})
it('gives lengths in whole hours', () => {
  const length = (low: number, high: number) => formatLength({ low, middle: low, high })
  expect(length(170, 290)).toBe('3 to 5 hours')
  expect(length(175, 190)).toBe('About 3 hours')
  expect(length(50, 65)).toBe('About 1 hour')
  expect(length(20, 100)).toBe('Up to 2 hours')
  expect(length(5, 20)).toBe('Less than 1 hour')
  expect(length(900, 78_000)).toBe('15 to 1,300 hours')
})
it('formats sizes', () => {
  expect(formatSize(undefined)).toBe('Not available')
  expect(formatSize(300 * 1024 ** 2)).toBe('300 MB')
  expect(formatSize(1.5 * 1024 ** 3)).toBe('1.5 GB')
  expect(formatSize(120 * 1024 ** 3)).toBe('120 GB')
})
it('names days by the calendar, not by 24 hour blocks', () => {
  expect(formatDay(at(2026, 6, 14, 23).toISOString(), NOW)).toBe('Yesterday')
  expect(formatDay(at(2026, 6, 15, 1).toISOString(), NOW)).toBe('Today')
  expect(formatDay(at(2026, 6, 5).toISOString(), NOW)).toBe('10 days ago')
  expect(formatDay(at(2025, 3, 2).toISOString(), NOW)).toBe('2 Mar 2025')
  expect(formatDay('nonsense', NOW)).toBe('Not available')
})
it('says Never only when the store knows that', () => {
  expect(formatLastPlayed({ playtimeMinutes: 0 }, NOW)).toBe('Never')
  expect(formatLastPlayed({ neverPlayed: true }, NOW)).toBe('Never')
  expect(formatLastPlayed({ neverPlayed: true, playtimeMinutes: 5 }, NOW)).toBe('Not available')
  expect(formatLastPlayed({ neverPlayed: true, lastPlayedAt: at(2026, 6, 14).toISOString() }, NOW)).toBe('Yesterday')
  expect(formatLastPlayed({}, NOW)).toBe('Not available')
})
it('describes the last sync', () => {
  expect(formatSince(undefined, NOW)).toBe('Never')
  expect(formatSince(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('5 min ago')
  expect(formatSince(new Date(NOW - 3_600_000).toISOString(), NOW)).toBe('1 hour ago')
})
