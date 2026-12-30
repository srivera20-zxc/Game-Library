import { describe, expect, it } from 'vitest'
import { InvalidInput } from '../input'
import { readAutomationDraft, readAutomationId, readAutomationsChange, readRunAnswer, readSide } from './input'
import { parseAutomations } from './record'

const A = 'aaaaaaaaaaaa'
const print = { bytes: 1, changedAt: 2, hash: 'a'.repeat(64) }
const run = { id: 'bbbbbbbbbbbb', does: 'run', path: 'C:\\Tools\\a.bat', print, args: ['x y'], window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'go' }
const close = { id: 'cccccccccccc', does: 'close', delay: 0 }
const one = { id: A, name: 'One', icon: 'heat', before: [run], after: [close] }
const session = { game: 'steam:1', title: 'Game', at: 5, automations: [A], programs: [{ pid: 9, at: 5, automation: A }], begun: [] }
const line = { id: 'dddddddddddd', at: 1, ms: 2, automation: 'One', step: 'a.bat', side: 'before', result: 'failed', code: 1, output: 'text' }

describe('the saved file', () => {
  it('comes back as it was', () => {
    const saved = { automations: [one], sessions: [session], log: [line] }
    expect(parseAutomations(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  })

  it('keeps what fits, and turns off an automation that has lost a step', () => {
    for (const step of [{ ...run, path: '\\\\server\\a.bat' }, { ...run, path: 'C:\\a.txt' }, { ...run, path: 'C:\\x\\..\\a.bat' }, { ...run, path: 'a.bat' }, { ...run, print: undefined }, { ...run, args: 'x y' }, { ...run, args: ['a\u0000b'] }, { ...run, does: 'format' }, { ...run, id: '1' }, close, null]) {
      expect(parseAutomations({ automations: [{ ...one, before: [step, { ...run, id: 'eeeeeeeeeeee' }] }] })?.automations).toEqual([{ ...one, before: [{ ...run, id: 'eeeeeeeeeeee' }], off: true }])
    }
    expect(parseAutomations({ automations: [one, { id: 'x' }, 5, { ...one, name: '' }], sessions: [{ ...session, automations: ['ffffffffffff'] }, { ...session, game: 'x' }, 7], log: [{ ...line, result: 'fine' }, 3] })).toEqual({ automations: [one], sessions: [], log: [] })
  })

  it('gives the usual choice where one is not known', () => {
    expect(parseAutomations({ automations: [{ ...one, icon: 'boat', before: [{ ...run, window: 'huge', then: 'later', limit: 1e9, delay: -1, onFail: 'explode', mayChange: 'yes' }] }] })?.automations[0]).toEqual({ ...one, icon: 'automatic' })
  })

  it('is refused as a whole only when nothing in it makes sense', () => {
    for (const bad of [null, [], 'x', {}, { automations: {} }]) expect(parseAutomations(bad)).toBeUndefined()
  })
})

describe('“Run as administrator”', () => {
  const read = (more: object) => parseAutomations({ automations: [{ ...one, before: [{ ...run, ...more }] }] })!.automations[0]!.before[0]
  it('is off unless the file says exactly that it is on, and never together with a file that may change', () => {
    expect(read({})).not.toHaveProperty('admin')
    expect(read({ admin: true })).toEqual({ ...run, admin: true })
    for (const admin of ['yes', 1, null, {}]) expect(read({ admin })).toEqual(run)
    expect(read({ admin: true, mayChange: true })).toEqual({ ...run, mayChange: true })
  })
  it('stays in the log, and with a program that is still open', () => {
    const saved = { automations: [one], sessions: [{ ...session, programs: [{ pid: 9, at: 5, automation: A, admin: 'a.bat' }] }], log: [{ ...line, admin: true }] }
    expect(parseAutomations(JSON.parse(JSON.stringify(saved)))).toEqual(saved)
  })
})

describe('what the page sends', () => {
  const step = { id: 'bbbbbbbbbbbb', does: 'run', args: [], window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'go', mayChange: false, admin: false }
  const draft = { name: ' My  steps ', icon: 'heat', before: [{ ...step, file: 'cccccccccccc', workFolder: null }], after: [close], outside: false }

  it('passes when every choice is one that the page offers', () => {
    expect(readAutomationDraft(draft)).toEqual({ ...draft, name: 'My steps' })
    expect(readAutomationsChange({ do: 'all', id: A, on: true })).toEqual({ do: 'all', id: A, on: true })
    expect(readAutomationsChange({ do: 'dropAfter', game: 'steam:1', id: 5 })).toEqual({ do: 'dropAfter', game: 'steam:1' })
    expect([readSide('after'), readRunAnswer('skip'), readAutomationId(A)]).toEqual(['after', 'skip', A])
  })

  it.each<[string, () => unknown]>([
    ['a path', () => readAutomationDraft({ ...draft, before: [{ ...step, path: 'C:\\a.bat' }] })],
    ['a path as the token', () => readAutomationDraft({ ...draft, before: [{ ...step, file: 'C:\\a.bat' }] })],
    ['a folder as the token', () => readAutomationDraft({ ...draft, before: [{ ...step, workFolder: 'C:\\' }] })],
    ['administrator rights for a file that may change', () => readAutomationDraft({ ...draft, before: [{ ...step, mayChange: true, admin: true }] })],
    ['administrator rights that are not yes or no', () => readAutomationDraft({ ...draft, before: [{ ...step, admin: 'yes' }] })],
    ['one line of arguments', () => readAutomationDraft({ ...draft, before: [{ ...step, args: '-a -b' }] })],
    ['an argument with two lines', () => readAutomationDraft({ ...draft, before: [{ ...step, args: ['a\r\nb'] }] })],
    ['too many arguments', () => readAutomationDraft({ ...draft, before: [{ ...step, args: Array(51).fill('a') }] })],
    ['a time limit of its own', () => readAutomationDraft({ ...draft, before: [{ ...step, limit: 1e6 }] })],
    ['closing before the game', () => readAutomationDraft({ ...draft, before: [close] })],
    ['"with the game" after it', () => readAutomationDraft({ ...draft, after: [{ ...step, then: 'with' }] })],
    ['two steps with one id', () => readAutomationDraft({ ...draft, after: [{ ...close, id: step.id }] })],
    ['too many steps', () => readAutomationDraft({ ...draft, before: Array(11).fill(step) })],
    ['no name', () => readAutomationDraft({ ...draft, name: '  ' })],
    ['a long name', () => readAutomationDraft({ ...draft, name: 'x'.repeat(41) })],
    ['another icon', () => readAutomationDraft({ ...draft, icon: '../x' })],
    ['a switch for all games', () => readAutomationDraft({ ...draft, all: true })],
    ['an unknown change', () => readAutomationsChange({ do: 'run', id: A })],
    ['a change without id', () => readAutomationsChange({ do: 'remove' })],
    ['a game that is none', () => readAutomationsChange({ do: 'runAfter', game: '../x' })],
    ['another side', () => readSide('during')],
    ['another answer', () => readRunAnswer('yes')]
  ])('is refused with %s', (_, read) => expect(read).toThrow(InvalidInput))
})
