import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { CHANGELOG } from './changelog'

it('starts with the version of this app', () => {
  expect(CHANGELOG[0]!.version).toBe(JSON.parse(readFileSync('package.json', 'utf8')).version)
})
