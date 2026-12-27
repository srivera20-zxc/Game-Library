/** Where the overlay's numbers come from, and what is wrong when they do not come. Shared by the main process and the interface. */

/** What the overlay needs. Each has its own order of sources, the best first. */
export const NEEDS = ['frames', 'latency', 'gpu', 'cpuHeat'] as const
export type Need = (typeof NEEDS)[number]

export type SourceName = 'rivatuner' | 'presentmon' | 'reflex' | 'estimate' | 'nvidia' | 'afterburner' | 'windows' | 'hwinfo' | 'coretemp'

/**
 * `ok`: the best source, or one as good. `limited`: a fallback that is slower or less exact. `none`: no numbers, and the user can do something.
 * `waiting`: too early to tell, for example because no game is in front.
 */
export interface SourceHealth {
  state: 'ok' | 'limited' | 'none' | 'waiting'
  from?: SourceName
}
export type LiveSources = Record<Need, SourceHealth>

/** Programs of others that share numbers. */
export const PROGRAMS = ['afterburner', 'rivatuner', 'hwinfo', 'coretemp'] as const
export type ProgramName = (typeof PROGRAMS)[number]
/** `silent`: it runs, but does not share what the overlay needs, for example because a setting in it is off. */
export type ProgramState = 'missing' | 'closed' | 'silent' | 'running'

/** What this PC has, whether the overlay is on or not. */
export interface SourceCheck {
  programs: Record<ProgramName, ProgramState>
  /** Whether this Windows account may record frames. `signOut`: allowed, but only after the user signs in to Windows again. */
  recording: 'allowed' | 'signOut' | 'denied'
}

/** What the app can do for the user. `get…` opens the maker's own page in the browser. */
export const SOURCE_FIXES = ['startAfterburner', 'startRivatuner', 'getAfterburner', 'getRivatuner', 'allowRecording'] as const
export type SourceFix = (typeof SOURCE_FIXES)[number]
