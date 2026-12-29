import { expect, it } from 'vitest'
import { DEFAULT_LOOK, DEFAULT_OVERLAY, type OverlayGame } from '../../shared/overlay'
import { checksFor, noticeOf, rowsOf, type Scene } from './overlay-help'

const game = (state: OverlayGame['state'], api = 'DirectX 11'): OverlayGame => ({ program: 'a.exe', title: 'A', state, api })
const checks = (scene: Partial<Scene>) => checksFor('A', { on: true, riva: true, config: DEFAULT_OVERLAY, ...scene }).map(({ id, tone, step }) => [id, tone, step].filter(Boolean).join(' '))

it('goes through the usual causes, and offers what can be changed', () => {
  expect(checks({ game: game('showing') })).toEqual(['rivatuner good', 'game good', 'directx good', 'text good spot'])
  expect(checks({ game: game('doubtful', 'DirectX 10') })).toEqual(['rivatuner good', 'game good', 'directx warn fix', 'text good spot'])
  expect(checks({ game: game('restart') })[2]).toBe('directx wait')
  expect(checks({ game: game('lost') })).toEqual(['rivatuner good', 'game warn undo', 'text good spot'])
  expect(checks({ game: game('waiting') })[1]).toBe('game wait windowed')
  expect(checks({ game: game('waiting'), config: { ...DEFAULT_OVERLAY, windowed: true } })[1]).toBe('game wait')
})
it('offers a fix that did not help only the way back, and one that the user did not need still a way forward', () => {
  expect(checks({ game: game('doubtful', 'DirectX 10'), fixed: 'still' })[2]).toBe('directx warn undo')
  expect(checks({ game: game('showing', 'DirectX 10') })[2]).toBe('directx good fix')
})
it('says nothing about the game while it cannot know', () => {
  expect(checks({ riva: false, game: game('showing') })).not.toContain('game good')
  expect(checks({ on: false, riva: undefined })).toEqual(['on warn on', 'text good spot'])
  expect(checks({})).toEqual(['rivatuner good', 'game wait', 'text good spot'])
  expect(checks({ fixed: 'restart' })[2]).toBe('directx wait')
})
it('knows text that is easy to miss, and where it is', () => {
  const text = (look: Partial<typeof DEFAULT_LOOK>) => checksFor('A', { on: true, config: { ...DEFAULT_OVERLAY, spot: 'topRight', look: { ...DEFAULT_LOOK, ...look } } }).at(-1)
  expect(text({ textOpacity: 45 })).toMatchObject({ title: 'Your text is only 45% visible', text: 'It is in the top right corner.', step: 'textOpacity' })
  expect(text({ size: 9 })).toMatchObject({ tone: 'warn', step: 'size' })
})
it('keeps a row for a warning after its game has closed, and only one while it is open', () => {
  const warning = { program: 'a.exe', title: 'A', state: 'doubtful' as const }
  expect(rowsOf({ warning })).toEqual([{ ...warning, closed: true }])
  expect(rowsOf({ warning, games: [game('doubtful')] })).toHaveLength(1)
  expect(noticeOf(warning)).toContain('may not show in A')
})
