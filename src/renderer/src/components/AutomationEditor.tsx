import { useRef, useState } from 'react'
import { AUTOMATION_ICONS, FILE_KINDS, LONGEST_ARGUMENTS, MOST_NAME, MOST_STEPS, PLACEHOLDERS, type Automation, type AutomationDraft, type AutomationIcon, type AutomationsApi, type PickedFile, type Side } from '../../../shared/automations'
import { delayChoices, describeClose, describeStep, draftStep, editStep, failChoices, kindName, limitChoices, newRun, newStepId, PROBLEMS, thenChoices, WINDOWS, withFile, type EditedRun, type EditedStep } from '../automations'
import { useOrder } from '../order'
import { AdminBadge } from './AutomationParts'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { Popover } from './Popup'

interface Props {
  api: AutomationsApi
  /** Missing: a new one. */
  automation: Automation | undefined
  /** Gives what is wrong, if anything. */
  onSave: (draft: AutomationDraft) => Promise<string | undefined>
  onClose: () => void
}

const ICON_NAMES: Record<AutomationIcon, string> = {
  automatic: 'Lightning', play: 'Play', power: 'Power', gauge: 'Gauge', heat: 'Heat', screen: 'Screen', palette: 'Palette', controller: 'Controller', sync: 'Sync', clock: 'Clock',
  shield: 'Shield', puzzle: 'Puzzle', layers: 'Layers', folder: 'Folder', drive: 'Drive', star: 'Star', heart: 'Heart', flag: 'Flag', dice: 'Dice', filter: 'Filter'
}

const SIDES: Record<Side, { title: string; help: string }> = {
  before: { title: 'Before the game', help: 'From top to bottom, when you press Play. The game starts after the last one.' },
  after: { title: 'After the game', help: 'From top to bottom, a few seconds after the game itself has closed.' }
}

export function AutomationEditor({ api, automation, onSave, onClose }: Props) {
  const [name, setName] = useState(automation?.name ?? '')
  const [icon, setIcon] = useState<AutomationIcon>(automation?.icon ?? 'automatic')
  const [steps, setSteps] = useState<Record<Side, EditedStep[]>>(() => ({ before: (automation?.before ?? []).map(editStep), after: (automation?.after ?? []).map(editStep) }))
  const [outside, setOutside] = useState(automation?.outside === true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const change = (side: Side, next: (now: EditedStep[]) => EditedStep[]) => {
    setSteps((now) => ({ ...now, [side]: next(now[side]) }))
    setError('')
  }
  /** Windows' own dialog, which the app opens. */
  const pick = async (use: (picked: PickedFile) => void) => {
    setError('')
    setBusy(true)
    try {
      const result = await api.pickAutomationFile()
      if (!result.ok) setError(result.error)
      else if (result.picked) use(result.picked)
    } catch {
      setError('Something went wrong. Try again.')
    } finally {
      setBusy(false)
    }
  }
  const pickFolder = async (use: (token: string, path: string) => void) => {
    const result = await api.pickAutomationFolder()
    if (!result.ok) setError(result.error)
    else if (result.picked) use(result.picked.token, result.picked.path)
  }
  const save = async () => {
    if (busy) return
    if (!name.trim()) return setError('Give it a name.')
    if (steps.before.length + steps.after.length === 0) return setError('Add at least one step.')
    const open = [...steps.before, ...steps.after].find((step) => !draftStep(step))
    if (open?.does === 'run') return setError(`A quotation mark in the arguments of ${open.file} is not closed.`)
    const drafts = (side: Side) => steps[side].map((step) => draftStep(step)!)
    setBusy(true)
    const problem = await onSave({ ...(automation && { id: automation.id }), name: name.trim(), icon, before: drafts('before'), after: drafts('after'), outside })
    setBusy(false)
    if (problem) setError(problem)
  }

  const staysOpen = steps.before.some((step) => step.does === 'run' && step.then !== 'wait')
  return (
    <Dialog wide title={automation ? `Edit “${automation.name}”` : 'New automation'} confirm={busy ? 'One moment' : 'Save'} error={error} onConfirm={() => void save()} onClose={onClose}>
      <div className="auto-editor">
        <div className="auto-name">
          <Popover label="Choose an icon" className="button auto-icon" content={(close) =>
            <div className="auto-icons" role="group" aria-label="Icon">
              {AUTOMATION_ICONS.map((one) => <button key={one} type="button" className="icon-button" data-autofocus={one === icon || undefined} aria-label={ICON_NAMES[one]} title={ICON_NAMES[one]} aria-pressed={one === icon} onClick={() => { setIcon(one); close() }}><Icon name={one} /></button>)}
            </div>
          }><Icon name={icon} /><span className="sr-only">Icon: {ICON_NAMES[icon]}</span><Icon name="chevron" className="chevron" /></Popover>
          <label className="field">
            Name
            <input data-autofocus type="text" value={name} maxLength={MOST_NAME} spellCheck={false} placeholder="Such as: Quiet fans" onChange={(event) => { setName(event.target.value); setError('') }} />
          </label>
        </div>
        {(['before', 'after'] as const).map((side) => (
          <Steps key={side} side={side} steps={steps[side]} onChange={(next) => change(side, next)} onPick={pick} onPickFolder={pickFolder} staysOpen={staysOpen} busy={busy} />
        ))}
        <section className="switch-row editor-options">
          <div>
            <label htmlFor="auto-outside">Also after games that you start elsewhere</label>
            <p id="auto-outside-help">For a game that you open in Steam or another launcher. The steps before it cannot run in time, so only the ones after it do. The app sees such a game only while this window shows.</p>
          </div>
          <input type="checkbox" role="switch" id="auto-outside" aria-describedby="auto-outside-help" checked={outside} onChange={(event) => setOutside(event.target.checked)} />
        </section>
      </div>
    </Dialog>
  )
}

interface StepsProps {
  side: Side
  steps: EditedStep[]
  onChange: (next: (now: EditedStep[]) => EditedStep[]) => void
  onPick: (use: (picked: PickedFile) => void) => Promise<void>
  onPickFolder: (use: (token: string, path: string) => void) => Promise<void>
  /** Whether a step before the game leaves something open. */
  staysOpen: boolean
  busy: boolean
}

function Steps({ side, steps, onChange, onPick, onPickFolder, staysOpen, busy }: StepsProps) {
  const { list, dragged, handle } = useOrder(steps, (next) => onChange(() => next))
  const add = useRef<HTMLButtonElement>(null)
  const patch = (id: string, next: (step: EditedRun) => EditedRun) => onChange((now) => now.map((step) => (step.id === id && step.does === 'run' ? next(step) : step)))
  const remove = (id: string) => {
    onChange((now) => now.filter((step) => step.id !== id))
    add.current?.focus()
  }
  const full = steps.length >= MOST_STEPS
  return (
    <section className="auto-side" aria-labelledby={`auto-${side}`}>
      <h3 id={`auto-${side}`}>{SIDES[side].title}</h3>
      <p className="muted">{SIDES[side].help}</p>
      {steps.length > 0 && (
        <ul ref={list} className="auto-steps">
          {steps.map((step, at) => {
            const name = step.does === 'close' ? 'Close what was started' : step.file
            return (
              <li key={step.id} className={step.id === dragged ? 'dragged' : undefined}>
                <div className="auto-step-head">
                  {steps.length > 1 && <button type="button" className="ov-grip" aria-label={`Move ${name}, place ${at + 1} of ${steps.length}. Use the up and down arrows.`} title="Drag to change the order" {...handle(step.id, at)}><Icon name="list" /></button>}
                  <span className="mod-words">
                    <span className="auto-step-title"><strong title={step.does === 'run' ? `${step.folder}\\${step.file}` : undefined}>{name}</strong>{step.does === 'run' && step.admin && <AdminBadge />}</span>
                    <span className="muted">{step.does === 'close' ? describeClose(step) : describeStep(step, side)}</span>
                    {step.does === 'run' && step.line.trim() && <code title={step.line}>{step.line}</code>}
                  </span>
                  <button type="button" className="icon-button" aria-label={`Remove ${name}`} title="Remove" onClick={() => remove(step.id)}><Icon name="close" /></button>
                </div>
                {step.does === 'run' && step.problem && <p className="mod-share"><Icon name="warning" /><span>{{ none: 'Choose its file.', gone: 'The file is not there any more. Choose it again.', changed: 'The file is not the same as when you chose it. Look at it, and then choose it again.', host: PROBLEMS.host.replace(/^c/, 'C') }[step.problem]}</span></p>}
                {step.does === 'run' && step.problem === 'none' && <button type="button" className="button" disabled={busy} onClick={() => void onPick((picked) => patch(step.id, (now) => withFile(now, picked)))}>Choose file</button>}
                {step.does === 'close' ? (
                  <>
                    <label className="field">Wait before it<Choice value={step.delay} options={delayChoices(step.delay)} onChange={(delay) => onChange((now) => now.map((one) => (one.id === step.id ? { ...one, delay } : one)))} /></label>
                    <p className="muted">{staysOpen ? 'It asks each window to close first, as its X does, and ends what is still open after that. Programs that were open before stay open.' : 'No step before the game leaves anything open yet, so there is nothing to close.'}</p>
                  </>
                ) : (
                  <RunOptions step={step} side={side} busy={busy} onChange={(next) => patch(step.id, (now) => ({ ...now, ...next }))} onFile={() => void onPick((picked) => patch(step.id, (now) => withFile(now, picked)))} onFolder={() => void onPickFolder((folderToken, workFolder) => patch(step.id, (now) => ({ ...now, folderToken, workFolder })))} />
                )}
              </li>
            )
          })}
        </ul>
      )}
      <div className="save-buttons">
        <button ref={add} type="button" className="button compact" disabled={full || busy} onClick={() => void onPick((picked) => onChange((now) => [...now, newRun(picked)]))}><Icon name="plus" />Add a program or script</button>
        {side === 'after' && !steps.some(({ does }) => does === 'close') && <button type="button" className="button compact" disabled={full} onClick={() => onChange((now) => [...now, { id: newStepId(), does: 'close', delay: 0 }])}><Icon name="close" />Close what was started</button>}
      </div>
    </section>
  )
}

function Choice<T extends string | number>({ value, options, onChange }: { value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return <select value={value} onChange={(event) => { const found = options.find(([one]) => String(one) === event.target.value); if (found) onChange(found[0]) }}>{options.map(([one, label]) => <option key={one} value={one}>{label}</option>)}</select>
}

interface OptionsProps {
  step: EditedRun
  side: Side
  busy: boolean
  onChange: (patch: Partial<EditedRun>) => void
  onFile: () => void
  onFolder: () => void
}

const LANGUAGE: Partial<Record<EditedRun['kind'], string>> = {
  batch: 'Batch files read a few characters in their own way, such as % and !. The app passes each argument so that it can never run as a command.',
  powershell: 'Windows often does not let PowerShell run script files. The app lifts that for this one run only, and changes no setting of Windows. Steam can refuse to start some online games while PowerShell is open, so let it end before the game.',
  autohotkey: 'It runs with AutoHotkey, which has to be on this PC. Some online games do not start, or ban you, while an AutoHotkey script is open. Close it before you play those.',
  python: 'It runs with Python, which has to be on this PC.',
  script: 'It runs with the script host of Windows.'
}

/** What the question of Windows says instead of the file. */
const HOSTS: Partial<Record<EditedRun['kind'], string>> = { batch: 'Windows Command Processor', powershell: 'Windows PowerShell', script: 'Microsoft Console Based Script Host', autohotkey: 'AutoHotkey', python: 'Python' }

function RunOptions({ step, side, busy, onChange, onFile, onFolder }: OptionsProps) {
  const waits = step.then === 'wait'
  return (
    <details className="auto-options">
      <summary>Options</summary>
      <div className="mod-fields">
        <div className="auto-file">
          <span className="mod-words"><span className="muted">{kindName(step)}</span><span title={step.folder}>{step.folder || 'No file yet'}</span></span>
          <button type="button" className="button" disabled={busy} onClick={onFile}>Choose another file</button>
        </div>
        <label className="field auto-wide">
          Arguments
          <input type="text" value={step.line} maxLength={LONGEST_ARGUMENTS} spellCheck={false} autoComplete="off" placeholder="None" aria-describedby={`args-${step.id}`} onChange={(event) => onChange({ line: event.target.value })} />
          <small id={`args-${step.id}`}>A space separates two of them, unless it is between quotation marks. You can use {Object.entries(PLACEHOLDERS).map(([word, what], i) => <span key={word}>{i > 0 && (i === 2 ? ' and ' : ', ')}<code>{word}</code> for {what}</span>)}.</small>
        </label>
        <div className="auto-file">
          <span className="mod-words"><span className="muted">Runs in</span><span title={step.workFolder ?? step.folder}>{step.workFolder ?? 'The folder of the file'}</span></span>
          {step.workFolder && <button type="button" className="link" onClick={() => onChange({ workFolder: undefined, folderToken: null })}>Use the folder of the file</button>}
          <button type="button" className="button" onClick={onFolder}>Choose</button>
        </div>
        <label className="field">When it has started<Choice value={step.then} options={thenChoices(side)} onChange={(then) => onChange({ then })} /></label>
        {waits ? <label className="field">Stop it after<Choice value={step.limit} options={limitChoices(step.limit)} onChange={(limit) => onChange({ limit })} /></label> : <p className="muted auto-stays">It stays open until it ends by itself, or until “Close what was started”.</p>}
        <label className="field">Its window<Choice value={step.window} options={Object.entries(WINDOWS) as [EditedRun['window'], string][]} onChange={(window) => onChange({ window })} /></label>
        <label className="field">Wait before it<Choice value={step.delay} options={delayChoices(step.delay)} onChange={(delay) => onChange({ delay })} /></label>
        {step.then !== 'with' && <label className="field">If it does not work<Choice value={step.onFail} options={failChoices(side)} onChange={(onFail) => onChange({ onFail })} /></label>}
        <div className="auto-wide auto-hints">
          <label className="check"><input type="checkbox" checked={step.mayChange} disabled={step.admin} aria-describedby={step.admin ? `both-${step.id}` : undefined} onChange={(event) => onChange({ mayChange: event.target.checked })} /><span>This file may change, for example when it updates itself</span></label>
          <label className="check"><input type="checkbox" checked={step.admin} disabled={step.mayChange} aria-describedby={`admin-${step.id}`} onChange={(event) => onChange({ admin: event.target.checked })} /><span>Run as administrator</span></label>
          <p id={`admin-${step.id}`} className="muted">Windows asks you each time. Choose it only for a file that you trust, because it can then change everything on this PC.{step.mayChange && ' It is not possible for a file that may change: whatever that file has become would run with full rights, unchecked.'}</p>
          {step.admin && (
            <>
              <p id={`both-${step.id}`} className="muted">The file cannot be one that may change, because whatever it has become would run with full rights, unchecked.</p>
              {step.changeable && <p className="mod-share"><Icon name="warning" /><span>Other programs can change this file{step.kind === 'program' ? '' : ', or the program that runs it,'} without asking you. The app does not run the file after a change, but it cannot check what the file uses. A folder such as Program Files is safer.</span></p>}
              <p className="muted">The app cannot keep what it writes. Windows may not let the app end it, so it can stay open after its time limit, when you skip it, and after “Close what was started”.</p>
              {HOSTS[step.kind] && <p className="muted">The question names “{HOSTS[step.kind]}”, which runs the file, and not the file itself.</p>}
              {step.then === 'with' && <p className="muted">The question comes while the game opens, and can cover it.</p>}
            </>
          )}
        </div>
        <div className="muted auto-wide auto-hints">
          {LANGUAGE[step.kind] && <p>{LANGUAGE[step.kind]}</p>}
          {!step.admin && <p>If it asks for administrator rights by itself, Windows asks you each time too.</p>}
        </div>
      </div>
    </details>
  )
}

export const FILE_TYPES = Object.keys(FILE_KINDS).map((type) => `.${type}`).join(', ')
