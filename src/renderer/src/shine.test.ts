import { expect, it } from 'vitest'
import { nearestAngle } from './shine'

it('turns the light the short way round', () => {
  expect(nearestAngle(170, -170)).toBe(190)
  expect(nearestAngle(-170, 170)).toBe(-190)
  expect(nearestAngle(725, 10)).toBe(730)
  expect(nearestAngle(0, 90)).toBe(90)
})
