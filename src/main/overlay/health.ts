/** Says for each need where its numbers come from, and whether something is wrong. */
import { NEEDS, type LiveSources, type SourceHealth, type SourceName } from '../../shared/sources'
import { Steady } from './steady'

/** `denied`: Windows does not let this account do it. */
export type RunState = 'starting' | 'running' | 'ended' | 'denied'

export interface Facts {
  /** The program that brings most of the numbers. */
  helper: RunState
  presentmon: RunState
  /** Whether a game is being measured. */
  game: boolean
  frames?: SourceName
  /** A game fills the screen, and RivaTuner is not in it. */
  unseen: boolean
  latency?: SourceName
  /** The latency leaves out the way to the screen. */
  latencyShort?: boolean
  gpu?: SourceName
  /** The graphics card has had time to answer. */
  gpuLate: boolean
  /** `none`: no program shares one. Undefined: not known yet. */
  heat?: SourceName | 'none'
}

const LIMITED: SourceName[] = ['presentmon', 'estimate', 'windows']
const failed = (state: RunState): boolean => state === 'ended' || state === 'denied'

export function judge(facts: Facts): LiveSources {
  const none: SourceHealth = { state: 'none' }
  if (failed(facts.helper)) return { frames: none, latency: none, gpu: none, cpuHeat: none }
  const from = (source: SourceName | undefined, missing: boolean, limited = source !== undefined && LIMITED.includes(source)): SourceHealth =>
    source ? { state: limited ? 'limited' : 'ok', from: source } : missing ? none : { state: 'waiting' }
  const { frames, latency, gpu, heat } = facts
  const deaf = facts.game && failed(facts.presentmon)
  return {
    frames: from(facts.game ? frames : undefined, facts.unseen),
    // From PresentMon it is the game's own word.
    latency: from(facts.game ? latency : undefined, deaf, latency === 'estimate' || facts.latencyShort === true),
    gpu: from(gpu, facts.gpuLate),
    cpuHeat: from(heat === 'none' ? undefined : heat, heat === 'none')
  }
}

const LASTS_MS = 2000

export class Health {
  private readonly needs = Object.fromEntries(NEEDS.map((need) => [need, new Steady<SourceHealth>({ state: 'waiting' }, LASTS_MS)])) as Record<(typeof NEEDS)[number], Steady<SourceHealth>>

  look(facts: Facts, now: number): void {
    const next = judge(facts)
    for (const need of NEEDS) this.needs[need].look(next[need], now)
  }

  get sources(): LiveSources {
    const { frames, latency, gpu, cpuHeat } = this.needs
    return { frames: frames.value, latency: latency.value, gpu: gpu.value, cpuHeat: cpuHeat.value }
  }
}
