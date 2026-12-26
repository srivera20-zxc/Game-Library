import { expect, it } from 'vitest'
import { scrollSpeed } from './middle-button'

it('scrolls faster further away, and not at all near the start', () => {
  expect([0, 10, -10].map(scrollSpeed).every((speed) => speed === 0)).toBe(true)
  expect(scrollSpeed(60)).toBe(400)
  expect(scrollSpeed(-60)).toBe(-400)
})
