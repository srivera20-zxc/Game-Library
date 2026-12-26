import { expect, test } from 'vitest'
import { steamGenres, tidyGenres } from './genres'

test('stores that mean the same genre get one spelling', () => {
  expect(tidyGenres(['RPG'])).toEqual(['Role-playing'])
  expect(tidyGenres(['Role playing', 'RPG', 'Shooter'])).toEqual(['Role-playing', 'Shooter'])
  expect(tidyGenres(['Action & adventure'])).toEqual(tidyGenres(['Action-Adventure']))
  expect(tidyGenres(['Some New Genre'])).toEqual(['Some New Genre'])
  expect(tidyGenres(['Other'])).toBeUndefined()
  expect(tidyGenres([])).toBeUndefined()
})

test('keeps the strongest Steam genres and drops tags that are not genres', () => {
  const names = new Map([[1, 'Great Soundtrack'], [2, 'RPG'], [3, 'Open World'], [4, 'Racing'], [5, 'Singleplayer']])
  const tags = [{ id: 1, weight: 900 }, { id: 3, weight: 400 }, { id: 2, weight: 600 }, { id: 4, weight: 100 }, { id: 99, weight: 800 }]
  expect(steamGenres(tags, names)).toEqual(['Role-playing', 'Open World'])
  expect(steamGenres([{ id: 5, weight: 9 }], names)).toBeUndefined()
  expect(steamGenres(tags, new Map())).toBeUndefined()
})

test('a specific genre also counts as its broader one', () => {
  expect(tidyGenres(['Action RPG'])).toEqual(['Action RPG', 'Role-playing', 'Action'])
  expect(tidyGenres(['Action & adventure'])).toEqual(['Action-Adventure', 'Action', 'Adventure'])
  expect(tidyGenres(['FPS', 'Shooter'])).toEqual(['FPS', 'Shooter'])
  // The broader genre is added even when a game already has the most genres it can list.
  expect(tidyGenres(['A', 'B', 'C', 'D', 'JRPG'])).toContain('Role-playing')
  expect(tidyGenres(['Strategy'])).toEqual(['Strategy'])
})
