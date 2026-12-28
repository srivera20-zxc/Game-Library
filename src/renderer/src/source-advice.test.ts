import { describe, expect, it } from 'vitest'
import { DEFAULT_GROUPS, showOnly } from '../../shared/overlay'
import { NEEDS, type LiveSources, type ProgramState, type SourceCheck } from '../../shared/sources'
import { advise, needsOf } from './source-advice'

/** RivaTuner runs unless a test says otherwise. */
const pc = (recording: SourceCheck['recording'], programs: Partial<Record<keyof SourceCheck['programs'], ProgramState>> = {}): SourceCheck =>
  ({ recording, programs: { afterburner: 'missing', rivatuner: 'running', hwinfo: 'missing', coretemp: 'missing', ...programs } })
const live = (over: Partial<LiveSources>): LiveSources => ({ frames: { state: 'waiting' }, latency: { state: 'waiting' }, gpu: { state: 'waiting' }, cpuHeat: { state: 'waiting' }, ...over })
const brief = (...args: Parameters<typeof advise>) => advise(...args).problems.map(({ title, fixes }) => [title, ...fixes])
const HEAT = 'Processor temperature cannot be read'

it('is quiet on a PC with everything, and needs RivaTuner', () => {
  expect(advise(pc('allowed', { afterburner: 'running', rivatuner: 'running' }), undefined)).toMatchObject({ problems: [], options: [] })
  const without = advise(pc('allowed', { afterburner: 'running', rivatuner: 'missing' }), undefined)
  // One cause of two missing numbers, explained once.
  expect(without.problems.map(({ title, needs, fixes }) => [title, needs, fixes])).toEqual([['The overlay needs RivaTuner', ['frames', 'latency'], ['getRivatuner']]])
  expect(without.options).toEqual([])
  expect(brief(pc('denied', { afterburner: 'running', rivatuner: 'closed' }), undefined)).toEqual([['The overlay needs RivaTuner', 'startRivatuner']])
  // Also when no number of its own shows.
  expect(advise(pc('allowed', { rivatuner: 'closed' }), undefined, ['gpu']).problems).toHaveLength(1)
})

it('says when RivaTuner is open but not in the game', () => {
  const { problems } = advise(pc('allowed', { rivatuner: 'running', afterburner: 'running' }), live({ frames: { state: 'none' } }))
  expect(problems.map(({ id }) => id)).toEqual(['noFrames'])
})

describe('the processor temperature', () => {
  it('has one way out for each state of the programs', () => {
    expect(brief(pc('allowed', { afterburner: 'closed' }), undefined)).toEqual([[HEAT, 'startAfterburner']])
    expect(brief(pc('allowed', { coretemp: 'running' }), undefined)).toEqual([])
    expect(advise(pc('allowed', { afterburner: 'silent' }), undefined).problems[0]!.steps.join()).toContain('tick “CPU temperature”')
    expect(advise(pc('allowed', { hwinfo: 'closed' }), undefined).problems[0]!.steps.join()).toContain('Shared Memory Support')
  })
  it('is only an offer on a PC with none of the programs, as most are', () => {
    const { problems, options, summary, rows } = advise(pc('allowed'), live({ cpuHeat: { state: 'none' } }))
    expect(problems).toEqual([])
    expect(options.map(({ title, fixes }) => [title, ...fixes])).toContainEqual(['Show processor temperature', 'getAfterburner'])
    expect(summary).toContain('all set')
    expect(rows[3]).toMatchObject({ need: 'cpuHeat', label: 'Not set up', about: expect.stringMatching(/^Optional\./) })
  })
  it('believes the overlay more than the list of programs', () => {
    const check = pc('allowed', { hwinfo: 'running' })
    expect(brief(check, live({}))).toEqual([])
    expect(brief(check, live({ cpuHeat: { state: 'none' } }))).toEqual([[HEAT]])
    expect(brief(pc('allowed', { afterburner: 'closed' }), live({ cpuHeat: { state: 'ok', from: 'coretemp' } }))).toEqual([])
  })
})

describe('recording', () => {
  const deaf = live({ frames: { state: 'ok', from: 'rivatuner' }, latency: { state: 'none' } })
  it('is needed when the game says no latency', () => {
    expect(brief(pc('denied', { afterburner: 'running' }), deaf)).toEqual([['Latency cannot be read', 'allowRecording']])
    expect(brief(pc('signOut', { afterburner: 'running' }), deaf)).toEqual([['Latency cannot be read']])
  })
  it('says beforehand what it changes', () => {
    const [problem] = advise(pc('denied', { afterburner: 'running' }), deaf).problems
    expect(problem!.steps.join(' ')).toMatch(/adds your Windows account.*Performance Log Users.*administrator.*Sign out/s)
  })
  it('is only an offer while RivaTuner gives the frame rate', () => {
    const { problems, options } = advise(pc('denied', { afterburner: 'running', rivatuner: 'running' }), undefined)
    expect(problems).toEqual([])
    expect(options.map(({ fixes }) => fixes)).toEqual([['allowRecording']])
  })
  it('does not say that frames are missing when only the latency is', () => {
    const [problem] = advise(pc('allowed', { rivatuner: 'running', afterburner: 'running' }), live({ frames: { state: 'ok', from: 'rivatuner' }, latency: { state: 'none' } })).problems
    expect(problem).toMatchObject({ title: 'Latency cannot be read', id: 'noLatency' })
  })
})

it('says that numbers come in only when the overlay hears them', () => {
  const check = pc('allowed', { hwinfo: 'running' })
  const ok = { state: 'ok' } as const
  expect(advise(check, undefined).summary).toContain('all set')
  expect(advise(check, live({ frames: ok })).summary).toContain('all set')
  expect(advise(check, { frames: ok, latency: ok, gpu: ok, cpuHeat: ok }).summary).toBe('Your numbers are coming in.')
})

it('warns only about numbers that the user shows', () => {
  const needs = needsOf(showOnly(DEFAULT_GROUPS, { fps: ['fps'], cpu: ['cpu'] }))
  expect(needs).toEqual(['frames'])
  const { problems, options } = advise(pc('allowed'), undefined, needs)
  expect(problems).toEqual([])
  expect(options.map(({ title }) => title)).toContain('Show processor temperature')
})

it('does not guess when the PC could not be looked at', () => {
  expect(advise(undefined, undefined)).toMatchObject({ summary: expect.stringContaining('could not look'), problems: [], rows: NEEDS.map(() => ({ state: 'waiting' })) })
  expect(brief(undefined, live({ cpuHeat: { state: 'none' } }))).toEqual([[HEAT]])
})

it('offers what Windows cannot say about an AMD or Intel card', () => {
  const card = live({ gpu: { state: 'limited', from: 'windows' }, cpuHeat: { state: 'ok', from: 'hwinfo' } })
  expect(advise(pc('allowed', { hwinfo: 'running', rivatuner: 'running' }), card).options.map(({ fixes }) => fixes)).toEqual([['getAfterburner']])
})
