import { describe, expect, it } from 'vitest'
import type { RunStep } from '../../shared/automations'
import type { Game } from '../../shared/types'
import { describeStep, draftStep, editStep, formatTook, namesOf, newRun, usesText, withFile, type EditedRun } from './automations'
import { planAutomation } from './library'

const A = 'aaaaaaaaaaaa'
const step: RunStep = { id: 'bbbbbbbbbbbb', does: 'run', file: 'a.bat', folder: 'C:\\Tools', kind: 'batch', args: ['one', 'two words', '"'], window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'go' }
const game = (id: string, title = id): Game => ({ id, store: 'steam', storeGameId: id, title, access: 'owned', installed: true })

describe('a step in the editor', () => {
  it('goes back as it was when nothing changed, without its file', () => {
    expect(draftStep(editStep({ ...step, workFolder: 'D:\\x', mayChange: true }))).toEqual({ id: step.id, does: 'run', args: step.args, window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'go', mayChange: true, admin: false })
    expect(draftStep({ ...(editStep(step) as EditedRun), folderToken: null })).toMatchObject({ workFolder: null })
    expect(draftStep({ ...(editStep(step) as EditedRun), line: 'say "hello' })).toBeUndefined()
  })
  it('sends a new file as the token that the app gave for it', () => {
    const picked = { token: 'cccccccccccc', file: 'b.exe', folder: 'D:\\', kind: 'program' as const, window: 'minimised' as const, then: 'go' as const }
    expect(draftStep(newRun(picked))).toMatchObject({ file: 'cccccccccccc', args: [], window: 'minimised', then: 'go', limit: 60 })
    expect(draftStep(withFile(editStep({ ...step, problem: 'gone' }) as EditedRun, picked))).toMatchObject({ id: step.id, file: 'cccccccccccc', args: step.args, window: 'hidden' })
    expect(withFile(editStep({ ...step, problem: 'gone' }) as EditedRun, picked).problem).toBeUndefined()
  })
  it('keeps administrator rights only for the same file', () => {
    const admin = editStep({ ...step, admin: true }) as EditedRun
    expect(draftStep(admin)).toMatchObject({ admin: true, mayChange: false })
    const picked = { token: 'cccccccccccc', file: 'a.bat', folder: 'C:\\Tools', kind: 'batch' as const, window: 'hidden' as const, then: 'wait' as const }
    expect(withFile(admin, picked).admin).toBe(true)
    expect(withFile(admin, { ...picked, folder: 'D:\\' }).admin).toBe(false)
    expect(newRun(picked).admin).toBe(false)
  })
  it('says what it does', () => {
    expect(describeStep({ ...step, admin: true }, 'before')).toBe('As administrator · hidden · waits up to 1 min')
    expect(describeStep(step, 'before')).toBe('Hidden · waits up to 1 min')
    expect(describeStep({ ...step, delay: 5, then: 'go', window: 'normal', onFail: 'stop' }, 'before')).toBe('After 5 s · in a normal window · goes on at once · no game if it fails')
  })
})

describe('which games have it', () => {
  const games = [game('1', 'One'), game('2', 'Two'), game('3', 'Three')]
  it('is said in a few words', () => {
    const on = { automations: { [A]: true } }
    const off = { automations: { [A]: false } }
    expect(usesText({ id: A }, games, [], {})).toBe('No games yet')
    expect(usesText({ id: A, all: true }, games, [], { 2: off })).toBe('All games, except 1')
    expect(usesText({ id: A }, games, [], { 2: on })).toBe('Two')
    expect(usesText({ id: A }, games, [{ name: 'RPG', automations: [A] }], { 1: on, 2: on, 3: off })).toBe('2 games and the games in “RPG”, except 1')
    expect(usesText({ id: A }, games, [{ name: 'RPG', automations: [A] }], {})).toBe('The games in “RPG”')
    expect([namesOf(games), namesOf(games, 1), namesOf([games[0]!]), namesOf([])]).toEqual(['One, Three and Two', 'One and 2 more', 'One', ''])
  })
  it('changes only the games that need it, and can be undone', () => {
    const userData = { 1: { automations: { [A]: false } } }
    // Game 2 has it from a collection.
    const edit = planAutomation(userData, ['1', '2', '3'], A, (id) => id !== '3', true)
    expect(edit).toEqual({ ids: ['1', '3'], steps: [{ ids: ['1'], change: { automations: { [A]: null } }, undo: { automations: { [A]: false } } }, { ids: ['3'], change: { automations: { [A]: true } }, undo: { automations: { [A]: null } } }] })
  })
})

it('gives short times', () => expect([200, 3400, 75_000].map(formatTook)).toEqual(['under 1 s', '3.4 s', '1 min 15 s']))
