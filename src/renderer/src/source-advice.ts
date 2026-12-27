/** Turns what the PC has, and what the overlay hears, into words and steps. */
import type { Group, Metric } from '../../shared/overlay'
import { NEEDS, type LiveSources, type Need, type SourceCheck, type SourceFix, type SourceHealth, type SourceName } from '../../shared/sources'

export const NEED_NAMES: Record<Need, string> = { frames: 'Frame rate', latency: 'Latency', gpu: 'Graphics card', cpuHeat: 'Processor temperature' }

const SOURCES: Record<SourceName, string> = {
  rivatuner: 'RivaTuner Statistics Server',
  presentmon: 'Windows’ own record of the frames',
  reflex: 'the game itself, through NVIDIA Reflex',
  estimate: 'an estimate, marked with ≈',
  nvidia: 'the NVIDIA driver',
  afterburner: 'MSI Afterburner',
  windows: 'Windows',
  hwinfo: 'HWiNFO',
  coretemp: 'Core Temp'
}

export interface Advice {
  id: 'recording' | 'signOut' | 'noFrames' | 'noLatency' | 'afterburner' | 'heatSetting' | 'hwinfo' | 'coretemp' | 'gpu' | 'gpuMore' | 'rivatuner' | 'unknown'
  title: string
  /** One sentence. */
  why: string
  steps: string[]
  fixes: SourceFix[]
}

export interface Row {
  need: Need
  state: SourceHealth['state']
  text: string
}

export interface Report {
  /** The PC could be looked at. */
  known: boolean
  /** One line about everything. It says what is measured apart from what is only expected. */
  summary: string
  rows: Row[]
  /** What the user wants to see and cannot. */
  problems: Advice[]
  /** What would be better, but is not needed. */
  options: Advice[]
}

const NEED_OF: Partial<Record<Metric, Need>> = {
  fps: 'frames', real: 'frames', low: 'frames', frameTime: 'frames', gpuTime: 'frames', cpuTime: 'frames', latency: 'latency',
  gpu: 'gpu', gpuTemp: 'gpu', gpuPower: 'gpu', gpuClock: 'gpu', gpuFan: 'gpu', gpuMemory: 'gpu', cpuTemp: 'cpuHeat'
}

export const needsOf = (groups: Group[]): Need[] => {
  const needs = new Set(groups.flatMap(({ show }) => show.map((metric) => NEED_OF[metric])))
  return NEEDS.filter((need) => needs.has(need))
}

/** What to expect from this PC while nothing is measured. */
function expected(need: Need, { programs, recording }: SourceCheck): SourceHealth {
  const mayRecord = recording === 'allowed'
  const riva = programs.rivatuner === 'running'
  if (need === 'frames') return riva ? { state: 'ok', from: 'rivatuner' } : mayRecord ? { state: 'limited', from: 'presentmon' } : { state: 'none' }
  if (need === 'latency') return mayRecord ? { state: 'ok' } : riva ? { state: 'limited', from: 'reflex' } : { state: 'none' }
  if (need === 'gpu') return { state: 'ok' }
  const from = (['afterburner', 'hwinfo', 'coretemp'] as const).find((program) => programs[program] === 'running')
  return from ? { state: 'ok', from } : { state: 'none' }
}

const EXPECTED: Partial<Record<Need, string>> = { latency: 'From the game itself, or an estimate from the frames.', gpu: 'From its driver, or from Windows.' }

const RECORDING = {
  why: 'Windows does not let your account record frame times.',
  steps: [
    'Choose Allow recording. This adds your Windows account, and no other, to the Windows group Performance Log Users on this PC. Programs you run can then record performance data.',
    'Windows asks for an administrator, for Windows PowerShell. Choose Yes, or let an administrator type their password.',
    'Sign out of Windows and in again.'
  ]
}

/** What to do about a need without numbers. */
function solve(need: Need, { programs, recording }: SourceCheck, framesArrive = false): Omit<Advice, 'title'> {
  const { afterburner, rivatuner, hwinfo, coretemp } = programs
  if (need === 'gpu') return { id: 'gpu', why: 'Neither the driver nor Windows gives any numbers for it.', steps: ['Install the newest driver from the maker of your graphics card.', 'Restart the PC.'], fixes: [] }
  if (need === 'frames' || need === 'latency') {
    const riva: SourceFix[] = rivatuner === 'closed' ? ['startRivatuner'] : []
    const orRiva = riva.length > 0 ? ['Or start RivaTuner, which can read most games without this permission.'] : []
    if (recording === 'signOut') return { id: 'signOut', why: 'Your account may record frame times, but only after you sign in again.', steps: ['Save your work.', 'Sign out of Windows and in again. A restart does the same.', ...orRiva], fixes: riva }
    if (recording === 'denied') return { id: 'recording', why: RECORDING.why, steps: [...RECORDING.steps, ...orRiva], fixes: ['allowRecording', ...riva] }
    if (need === 'latency' && framesArrive) return { id: 'noLatency', why: 'This game gives no latency, and its frames do not tell it either.', steps: ['Turn the overlay off and on again.', 'If the game has a setting for NVIDIA Reflex, turn that on.'], fixes: [] }
    return {
      id: 'noFrames',
      why: 'No frames arrive from this game.',
      steps: ['Click in the game, so that it is in front.', 'For a game in a window, turn on “Also measure games in a window” below.', ...(riva.length > 0 ? ['If that does not help, start RivaTuner.'] : []), 'Turn the overlay off and on again.'],
      fixes: riva
    }
  }
  if (afterburner === 'closed') return {
    id: 'afterburner', why: 'Windows gives this number to no normal program. MSI Afterburner can read it, but it is not open.',
    steps: ['Choose Start MSI Afterburner, and Yes when Windows asks.', 'Keep it open while you play. In its settings, General, you can let it start with Windows.'], fixes: ['startAfterburner']
  }
  if (afterburner !== 'missing') return {
    id: 'heatSetting', why: 'MSI Afterburner is open, but does not share this number.',
    steps: ['In MSI Afterburner, open Settings (the gear), then the tab Monitoring.', 'In the list “Active hardware monitoring graphs”, tick “CPU temperature”.', 'Choose OK. If your processor is not in that list, HWiNFO or Core Temp can be used instead.'], fixes: []
  }
  if (hwinfo === 'running' || hwinfo === 'silent') return {
    id: 'hwinfo', why: 'HWiNFO is open, but does not share its numbers.',
    steps: ['In HWiNFO, open Settings, then General / User Interface.', 'Tick “Shared Memory Support” and choose OK.', 'Open Sensors in HWiNFO, and keep that window open.', 'The free version turns this off after 12 hours. Tick it again then.'], fixes: []
  }
  if (coretemp === 'running' || coretemp === 'silent') return { id: 'coretemp', why: 'Core Temp is open, but no number arrives.', steps: ['Close Core Temp and open it again.', 'If that does not help, use MSI Afterburner instead.'], fixes: ['getAfterburner'] }
  const closed = [hwinfo === 'closed' && 'HWiNFO', coretemp === 'closed' && 'Core Temp'].filter(Boolean).join(' or ')
  if (closed) return {
    id: closed.startsWith('HWiNFO') ? 'hwinfo' : 'coretemp', why: `Windows gives this number to no normal program. ${closed} can read it, but is not open.`,
    steps: [`Open ${closed} from the Start menu, and keep it open while you play.`, ...(hwinfo === 'closed' ? ['In HWiNFO, tick “Shared Memory Support” in Settings, General / User Interface, and open Sensors.'] : [])], fixes: []
  }
  return {
    id: 'afterburner', why: 'Windows gives this number to no normal program, so it needs a free program that reads it.',
    steps: ['Choose Get MSI Afterburner. It opens MSI’s own page. Other sites offer false copies.', 'Install it and open it. It works with every brand of graphics card.', 'In its Settings, Monitoring, tick “CPU temperature” and choose OK.', 'HWiNFO and Core Temp work too, if you have one of them.'], fixes: ['getAfterburner']
  }
}

const together = (names: string[]): string => names.map((name, i) => (i === 0 ? name : name.toLowerCase())).join(' and ')

/** `shown`: what the user has chosen to see. `live` is there only while the overlay is on. */
export function advise(check: SourceCheck | undefined, live: LiveSources | undefined, shown: readonly Need[] = NEEDS): Report {
  const health = (need: Need): SourceHealth => {
    const heard = live?.[need]
    return heard && heard.state !== 'waiting' ? heard : check ? expected(need, check) : { state: 'waiting' }
  }
  const rows = NEEDS.map((need): Row => {
    const { state, from } = health(need)
    const text = state === 'none' ? 'No numbers now.' : state === 'waiting' ? 'Not known yet.' : from ? `From ${SOURCES[from]}${need === 'latency' && from === 'reflex' && state === 'limited' ? ', up to the end of the graphics card’s work, so without the way to the screen' : ''}.` : (EXPECTED[need] ?? 'Ready.')
    return { need, state, text }
  })

  // One cause can take away several numbers, and needs its steps only once.
  const gather = (needs: Need[]): Advice[] => {
    const causes = new Map<string, { needs: Need[]; advice: Omit<Advice, 'title'> }>()
    for (const need of needs) {
      const advice: Omit<Advice, 'title'> = check ? solve(need, check, health('frames').state !== 'none') : { id: 'unknown', why: 'The app could not see which programs are open on this PC.', steps: ['Choose Check again.', 'If that does not help, restart Game Library.'], fixes: [] }
      const known = causes.get(advice.id)
      if (known) known.needs.push(need)
      else causes.set(advice.id, { needs: [need], advice })
    }
    return [...causes.values()].map(({ needs: with_, advice }) => ({ ...advice, title: `${together(with_.map((need) => NEED_NAMES[need]))} cannot be read` }))
  }
  const missing = NEEDS.filter((need) => health(need).state === 'none')
  const problems = gather(missing.filter((need) => shown.includes(need)))
  const options = gather(missing.filter((need) => !shown.includes(need))).filter(({ id }) => !problems.some((problem) => problem.id === id))
  const count = problems.length
  const heard = shown.every((need) => live && live[need].state !== 'waiting')
  const summary = count > 0 ? (count === 1 ? 'One thing needs your attention.' : `${count} things need your attention.`)
    : heard ? 'All the numbers you show are coming in.'
    : check ? 'This PC has what your numbers need.' : 'The app could not look at the programs on this PC. Choose Check again.'
  if (!check) return { known: false, summary, rows, problems, options }

  const { programs, recording } = check
  const has = (id: Advice['id']) => [...problems, ...options].some((advice) => advice.id === id)
  if (programs.rivatuner !== 'running' && (health('frames').from === 'presentmon' || health('latency').from === 'estimate')) options.push({
    id: 'rivatuner', title: 'The fastest frame rate, with RivaTuner', why: 'Everything works without it. While RivaTuner Statistics Server is open, the frame rate comes sooner, games with NVIDIA Reflex give their own latency, and the real frame rate shows with DLSS frame generation.',
    steps: programs.rivatuner === 'closed' ? ['Choose Start RivaTuner, and Yes when Windows asks.'] : ['Choose Get RivaTuner. It opens Guru3D, the only real place for it.', 'Install it, and keep it open while you play.'],
    fixes: [programs.rivatuner === 'closed' ? 'startRivatuner' : 'getRivatuner']
  })
  if (health('latency').state === 'limited' && recording !== 'allowed' && !has('recording') && !has('signOut')) options.push({ ...solve('latency', check), title: 'Latency in every game', why: `Now only games with NVIDIA Reflex show it. ${recording === 'signOut' ? 'Sign in again to see it in the others.' : RECORDING.why}` })
  if (health('gpu').from === 'windows' && programs.afterburner !== 'running' && programs.afterburner !== 'silent' && !has('afterburner')) options.push({
    id: 'gpuMore', title: 'Power and fan speed of the graphics card', why: 'Windows does not give these two. MSI Afterburner does, for most cards.',
    steps: programs.afterburner === 'closed' ? ['Choose Start MSI Afterburner, and Yes when Windows asks.'] : ['Choose Get MSI Afterburner. It opens MSI’s own page. Other sites offer false copies.', 'Install it, and keep it open while you play.'],
    fixes: [programs.afterburner === 'closed' ? 'startAfterburner' : 'getAfterburner']
  })
  return { known: true, summary, rows, problems, options }
}
