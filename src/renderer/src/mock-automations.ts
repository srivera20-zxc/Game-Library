import { DELAYS, FILE_KINDS, type Automation, type AutomationsApi, type AutomationsState, type PickedFile, type Progress, type RunStep, type Step, type StepRun } from '../../shared/automations'
import type { LibrarySnapshot, Result } from '../../shared/types'
import { newStepId } from './automations'

/**
 * Sample automations. `mode` is ?automations=: `none`, `run` (before a game), `delay`, `after`, `test`, `asking` (Windows asks for administrator rights), `ask` (games that the app cannot see),
 * `failed` (Play stops), `changed` (files that need attention), `many`, `picks` (which file "Add" gives: ps1, ahk or bad).
 */
export function mockAutomations(mode: string | null, get: () => LibrarySnapshot, update: (patch: Partial<LibrarySnapshot>) => void, drop: (id: string) => void) {
  const OK: Result = { ok: true }
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
  const now = Date.now()
  const id = (n: number): string => `aa${n.toString(16).padStart(10, '0')}`
  const files = new Map<string, { file: string; folder: string }>()
  let n = 100
  const program = (file: string, more: Partial<RunStep> = {}): RunStep => ({ id: id(n++), does: 'run', file, folder: 'D:\\Tools\\Scripts', kind: FILE_KINDS[file.split('.').at(-1)!]!, args: [], window: 'hidden', then: 'wait', limit: 60, delay: 0, onFail: 'go', ...more })
  const close = (delay = 0): Step => ({ id: id(n++), does: 'close', delay })
  const [QUIET, MAP, NIGHT, DRIVE] = [id(1), id(2), id(3), id(4)]

  const samples = (): Automation[] => mode === 'none' ? [] : [
    { id: QUIET, name: 'Fast fans', icon: 'heat', before: [program('fan-profile.bat', { args: ['fast', 'two words'], onFail: 'stop' })], after: [program('fan-profile.bat', { args: ['quiet'] })], all: true },
    { id: MAP, name: 'Map and tracker', icon: 'layers', before: [program('Interactive Map.exe', { folder: 'D:\\Tools\\Interactive Map', then: 'with', delay: DELAYS[4], window: 'minimised' }), program('tracker.ahk', { then: 'go' })], after: [close(2)] },
    { id: NIGHT, name: 'Pause the backup', icon: 'sync', before: [program('pause-backup.ps1', { args: ['-Minutes', '240'], admin: true, changeable: true, ...(mode === 'changed' && { problem: 'changed' }) })], after: [program('resume-backup.ps1', mode === 'changed' ? { problem: 'gone' } : {})], outside: true },
    { id: DRIVE, name: 'Wait for the network drive', icon: 'drive', off: true, before: [program('wait-for-drive.cmd', { limit: 120, onFail: 'stop', ...(mode === 'changed' && { problem: 'none', file: '', folder: '' }) })], after: [] },
    ...(mode === 'many' ? Array.from({ length: 14 }, (_, i): Automation => ({ id: id(20 + i), name: `Another one with a name that is long ${i + 1}`, icon: 'puzzle', before: [program(`step ${i + 1}.exe`, { then: 'go' })], after: [close()] })) : [])
  ]

  const line = (ago: number, more: Partial<StepRun>): StepRun => ({ id: id(n++), at: now - ago * 60_000, ms: 1200, automation: 'Fast fans', step: 'fan-profile.bat', side: 'before', result: 'done', code: 0, ...more })
  const log = (title: string, other: string): StepRun[] => mode === 'none' ? [] : [
    ...(mode === 'failed' ? [line(1, { game: title, result: 'failed', code: 3, ms: 2300, output: 'Looking for the fan controller\nNo answer on port 4\nThe profile “fast” was not set.' })] : []),
    line(30, { game: other, side: 'after', ms: 640, output: 'Profile: quiet' }),
    line(30, { game: other, side: 'after', automation: 'Map and tracker', step: undefined!, code: undefined!, why: 'Closed Interactive Map.exe and AutoHotkey64.exe.', ms: 2100 }),
    line(140, { game: other, automation: 'Map and tracker', step: 'Interactive Map.exe', result: 'started', code: undefined! }),
    line(141, { game: other, result: 'done', output: 'Profile: fast', ms: 830 }),
    line(1500, { automation: 'Wait for the network drive', step: 'wait-for-drive.cmd', result: 'late', code: undefined!, ms: 120_000, output: 'Waiting for N:\nWaiting for N:\nWaiting for N:' }),
    line(1520, { automation: 'Pause the backup', step: 'pause-backup.ps1', result: 'failed', code: undefined!, admin: true, why: 'You said no when Windows asked for permission.' }),
    line(2900, { game: title, side: 'after', ms: 700, afterRestart: true, output: 'Profile: quiet' }),
    line(4400, { game: title, automation: 'Pause the backup', step: 'resume-backup.ps1', side: 'after', result: 'left', code: undefined!, why: 'The file is not there any more.' }),
    line(4500, { game: title, result: 'skipped', code: undefined! })
  ].map((one) => Object.fromEntries(Object.entries(one).filter(([, value]) => value !== undefined)) as unknown as StepRun)

  const progress = (title: string): Progress | undefined => {
    const base = { game: title, automation: 'Fast fans', icon: 'heat', step: 'fan-profile.bat', number: 1, of: 3, since: Date.now() - 4000, until: Date.now() + 56_000 } as const
    switch (mode) {
      case 'run': return { ...base, purpose: 'play', side: 'before' }
      case 'asking': return { ...base, purpose: 'play', side: 'before', asking: true, until: undefined! }
      case 'delay': return { ...base, purpose: 'play', side: 'before', waiting: true, until: Date.now() + 9000 }
      case 'after': return { ...base, purpose: 'after', side: 'after', of: 2 }
      case 'test': return { ...base, purpose: 'test', side: 'before', game: undefined!, of: 1 }
      default: return undefined
    }
  }

  let state: AutomationsState
  const show = (patch: Partial<AutomationsState>): Result => {
    state = { ...state, ...patch }
    update({ automations: state })
    return OK
  }
  const list = (next: Automation[]): Result => show({ list: next })
  /** Plays a few steps, so that the panel can be seen at work. */
  const play = async (automation: Automation, side: 'before' | 'after'): Promise<Result> => {
    for (const [at, step] of automation[side].entries()) {
      show({ run: { purpose: 'test', side, automation: automation.name, icon: automation.icon, ...(step.does === 'run' && { step: step.file }), number: at + 1, of: automation[side].length, since: Date.now(), until: Date.now() + 60_000 } })
      await wait(1500)
      show({ log: [{ id: newStepId(), at: Date.now(), ms: 1500, automation: automation.name, ...(step.does === 'run' && { step: step.file }), side, result: 'done', code: 0, output: 'Ready.' }, ...state.log] })
    }
    delete state.run
    show({})
    return { ok: true, note: automation[side].length === 1 ? 'The step worked.' : `All ${automation[side].length} steps worked.` }
  }

  const picks: PickedFile[] = [
    { token: '', file: 'set up.bat', folder: 'D:\\Tools\\Scripts', kind: 'batch', window: 'hidden', then: 'wait', changeable: true },
    { token: '', file: 'Overlay Map.exe', folder: 'C:\\Program Files\\Overlay Map', kind: 'program', window: 'minimised', then: 'go' },
    { token: '', file: 'lights.ps1', folder: 'D:\\Tools\\Scripts', kind: 'powershell', window: 'hidden', then: 'wait' }
  ]
  const api: AutomationsApi = {
    async checkAutomations() {
      return OK
    },
    async pickAutomationFile() {
      const asked = new URLSearchParams(location.search).get('picks')
      if (asked === 'bad') return { ok: false, error: `The app cannot run this kind of file. Choose one that ends in ${Object.keys(FILE_KINDS).map((type) => `.${type}`).join(', ')}.` }
      const token = newStepId()
      const picked = asked === 'ahk' ? { ...picks[0]!, file: 'keys.ahk', kind: 'autohotkey' as const, then: 'go' as const, problem: 'host' as const } : asked === 'ps1' ? picks[2]! : picks[files.size % 3]!
      files.set(token, picked)
      return { ok: true, picked: { ...picked, token } }
    },
    async pickAutomationFolder() {
      return { ok: true, picked: { token: newStepId(), path: 'D:\\Tools\\Work folder' } }
    },
    async saveAutomation(draft) {
      if (state.list.some((one) => one.id !== draft.id && one.name.toLowerCase() === draft.name.toLowerCase())) return { ok: false, error: `“${draft.name}” already exists. Choose another name.` }
      const old = state.list.find((one) => one.id === draft.id)
      const known = new Map([...(old?.before ?? []), ...(old?.after ?? [])].map((step) => [step.id, step]))
      const steps = (side: 'before' | 'after'): Step[] => draft[side].map((step): Step => {
        if (step.does === 'close') return step
        const { file, workFolder, mayChange, admin, ...rest } = step
        const before = known.get(step.id)
        const from = file ? files.get(file)! : before?.does === 'run' ? { file: before.file, folder: before.folder } : { file: 'x.bat', folder: 'D:\\' }
        return { ...rest, file: from.file, folder: from.folder, kind: FILE_KINDS[from.file.split('.').at(-1)!.toLowerCase()]!, ...(workFolder && { workFolder: 'D:\\Tools\\Work folder' }), ...(mayChange && { mayChange }), ...(admin && { admin }) }
      })
      const next: Automation = { id: old?.id ?? newStepId(), name: draft.name, icon: draft.icon, before: steps('before'), after: steps('after'), ...(old?.all && { all: true as const }), ...(old?.off && { off: true as const }), ...(draft.outside && { outside: true as const }) }
      return list(old ? state.list.map((one) => (one === old ? next : one)) : [...state.list, next])
    },
    async changeAutomations(change) {
      await wait(60)
      switch (change.do) {
        case 'remove':
          list(state.list.filter((one) => one.id !== change.id))
          drop(change.id)
          return OK
        case 'duplicate': {
          const at = state.list.findIndex((one) => one.id === change.id)
          const { all: _, ...one } = state.list[at]!
          return list(state.list.toSpliced(at + 1, 0, { ...one, id: newStepId(), name: `${one.name} 2` }))
        }
        case 'on':
        case 'all': return list(state.list.map((one) => {
          if (one.id !== change.id) return one
          const { all, off, ...rest } = one
          return change.do === 'on' ? { ...rest, ...(all && { all }), ...(!change.on && { off: true as const }) } : { ...rest, ...(off && { off }), ...(change.on && { all: true as const }) }
        }))
        case 'useChanged': return list(state.list.map((one) => ({ ...one, before: one.before.map((step) => { if (step.id !== change.step || step.does === 'close') return step; const { problem: _, ...rest } = step; return rest }) })))
        case 'order': return list([...state.list].sort((a, b) => change.ids.indexOf(a.id) - change.ids.indexOf(b.id)))
        case 'clearLog': return show({ log: [] })
        case 'runAfter':
        case 'dropAfter': return show({ open: state.open.filter(({ id }) => id !== change.game) })
        case 'export': return { ok: true, note: 'Saved. The file holds the names, arguments and choices, but not your files.' }
        case 'import': return { ok: true, note: 'Imported, and turned off. Edit each one to choose its files.' }
        case 'show': return OK
      }
    },
    testAutomation: (id, side) => play(state.list.find((one) => one.id === id)!, side),
    async answerAutomation() {
      delete state.run
      return show({})
    }
  }

  /** The snapshot with the samples: one for all games but one, one for a collection, one for a few games. */
  const first = (snapshot: LibrarySnapshot): LibrarySnapshot => {
    const installed = snapshot.games.filter((game) => game.installed && game.store !== 'emulator')
    const [a, b, c, d] = installed
    if (!a || !b || !c || !d) {
      state = { list: samples(), log: [], open: [] }
      return { ...snapshot, automations: state }
    }
    const run = progress(a.title)
    const open = snapshot.running?.[0] ? installed.find((game) => game.id === snapshot.running![0]) : undefined
    state = {
      list: samples(), log: log(a.title, b.title), ...(run && { run }),
      open: mode === 'none' ? [] : mode === 'ask' ? [{ id: c.id, title: c.title, automations: [QUIET], asks: 'unseen' }, { id: d.id, title: d.title, automations: [QUIET, MAP], asks: 'old' }] : open ? [{ id: open.id, title: open.title, automations: [QUIET] }] : []
    }
    if (mode === 'none') return { ...snapshot, automations: state }
    const own = { [a.id]: { [MAP]: true }, [c.id]: { [QUIET]: false }, [d.id]: { [NIGHT]: true } }
    const userData = { ...snapshot.userData }
    for (const [game, automations] of Object.entries(own)) userData[game] = { ...userData[game], automations }
    return { ...snapshot, automations: state, userData, collections: snapshot.collections.map((collection, i) => (i === 0 ? { ...collection, automations: [NIGHT] } : collection)) }
  }
  return { api, first }
}

