import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { CHANGELOG, newsKey, newsSince } from './changelog'

it('starts with the version of this app', () => {
  expect(CHANGELOG[0]!.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version)
})

it('tells what is new since the version that the user read about, once', () => {
  const log = ['3.0.0', '2.1.0', '2.0.0'].map((version) => ({ version, changes: ['a', 'b'] }))
  const news = (seen: string | undefined, version = '3.0.0') => newsSince(seen, version, log).map((release) => release.version)
  expect(news('2.0.0:2')).toEqual(['3.0.0', '2.1.0'])
  expect(news('3.0.0:2')).toEqual([])
  expect(newsKey(log[0]!)).toBe('3.0.0:2')
  // The same version with more in it.
  expect(news('3.0.0:1')).toEqual(['3.0.0'])
  // Updated from a copy that did not keep this, and one that is not known.
  expect(news('')).toEqual(['3.0.0'])
  expect(news('1.0.0:4')).toEqual(['3.0.0'])
  // A new copy, and one whose list is of another version.
  expect(news(undefined)).toEqual([])
  expect(news('2.0.0:2', '9.0.0')).toEqual([])
})
