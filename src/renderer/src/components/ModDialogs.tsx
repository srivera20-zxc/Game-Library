import { useState } from 'react'
import { MOST_NOTE } from '../../../shared/saves'
import { OTHER_PLACE, type IfChanged, type ModPlan, type PickedMod } from '../../../shared/mods'
import { listed } from '../format'
import type { Standing } from '../../../shared/saves'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { sizeLine, type ModsApi } from './Mods'

const FEW = 3

interface AddProps {
  api: ModsApi
  gameId: string
  title: string
  /** Of the saves of this game. Missing when none were found. */
  saves: Standing | undefined
  picked: PickedMod
  pending: ReadonlySet<string>
  run: Run
  onClose: (isAdded: boolean) => void
  /** Back to the questions of its installer. */
  onBack?: (() => void) | undefined
}

/** Shows what an archive would do to the game, before it does anything. */
export function AddMod({ api, gameId, title, picked, saves, pending, run, onClose, onBack }: AddProps) {
  const [plan, setPlan] = useState<ModPlan>(picked.plan)
  const [name, setName] = useState(picked.name)
  const [on, setOn] = useState(picked.updates?.on ?? true)
  // Nothing to do when the last backup has the same saves.
  const [backsUp, setBacksUp] = useState(saves !== undefined && saves !== 'idle')
  const [error, setError] = useState<string>()
  const busy = pending.has('planMod') || pending.has('mods')
  const show = (place: string, strip: boolean) => void run('planMod', async () => {
    const answer = await api.planMod(picked.token, place, strip)
    // Shown here, because the dialog is in front of everything else.
    setError(answer.ok ? undefined : answer.error)
    if (answer.ok && answer.plan) setPlan(answer.plan)
    return { ok: true }
  })
  const add = () => {
    if (busy) return
    if (!name.trim()) return setError('Give the mod a name.')
    void run('mods', async () => {
      if (backsUp) {
        const backup = await api.backUpSaves([gameId], `Before the mod ${name}`.slice(0, MOST_NOTE))
        // Without the backup, the mod waits.
        if (!backup.ok) {
          void api.dropMod().catch(() => undefined)
          return { ok: false, error: `The mod was not added, because its saves could not be backed up. ${backup.error}` }
        }
      }
      return api.addMod(picked.token, plan.place, plan.strip, name, on)
    })
    onClose(true)
  }
  const { programs, updates, missing = [] } = picked
  const isOn = updates ? updates.on : true
  const one = plan.replaces === 1
  const rest = plan.total - plan.files.length
  return (
    <Dialog wide title={updates ? `Update ${updates.name}` : `Add a mod to ${title}`} confirm={updates ? (on ? 'Update' : 'Update and keep off') : on ? 'Add and turn on' : 'Add'} error={error} onConfirm={add} onClose={() => onClose(false)}
      aside={<label className="check"><input type="checkbox" checked={on} onChange={({ target }) => setOn(target.checked)} /><span>{updates && isOn ? 'Keep it on' : 'Turn it on now'}</span></label>}>
      <div className="mod-add">
        <div className="mod-fields">
          <label className="field">Name<input autoFocus maxLength={80} spellCheck={false} value={name} onFocus={({ target }) => target.select()} onChange={({ target }) => { setName(target.value); setError(undefined) }} /></label>
          <label className="field">Folder in the game
            <select value={plan.place} disabled={busy} onChange={({ target }) => show(target.value, plan.strip)}>
              {plan.places.map(({ id, into, suggested }) => <option key={id} value={id}>{into || 'The folder of the game'}{suggested ? ' (suggested)' : ''}</option>)}
              <option value={OTHER_PLACE}>Another folder…</option>
            </select>
          </label>
          {picked.outer && <label className="check"><input type="checkbox" checked={plan.strip} disabled={busy} onChange={({ target }) => show(plan.place, target.checked)} /><span>Leave out the folder “{picked.outer}” that everything is in</span></label>}
          {saves && <label className="check"><input type="checkbox" checked={backsUp} onChange={({ target }) => setBacksUp(target.checked)} /><span>Back up the saves of this game first{saves === 'idle' && <span className="muted"> (the last backup has the same)</span>}</span></label>}
        </div>

        <ul className="mod-facts">
          {updates && <li><Icon name="sync" /><span><strong>{updates.from && updates.to ? `From version ${updates.from} to ${updates.to}.` : 'Takes the place of the version that you have.'}</strong> The app keeps the old one, so you can go back to it.</span></li>}
          {onBack && <li><Icon name="check" /><span>These are the files for your choices. <button type="button" className="link" disabled={busy} onClick={onBack}>Change the choices</button></span></li>}
          {picked.script && <li data-warns><Icon name="warning" /><span><strong>Has a script for its installation.</strong> The app never runs a script from a mod, because it could do anything on your PC. Without it, the mod may not work. Its page may say how to add it by hand.</span></li>}
          {missing.length > 0 && <li data-warns><Icon name="warning" /><span><strong>Its installer names files that are not in the archive:</strong> {listed([...missing.slice(0, FEW), ...(missing.length > FEW ? ['others'] : [])], 'and')}. The mod may not be complete.</span></li>}
          <li><Icon name={plan.replaces > 0 ? 'undo' : 'check'} /><span>{plan.replaces > 0 ? <><strong>Replaces {one ? '1 file' : `${plan.replaces.toLocaleString('en')} files`} of the game.</strong> The app keeps {one ? 'it, and puts it' : 'them, and puts them'} back when you turn the mod off.</> : 'It replaces no file of the game.'}</span></li>
          {plan.shares.map(({ name: other, files, on: isOn }) => <li key={other}><Icon name="layers" /><span><strong>{files === 1 ? '1 file is' : `${files} files are`} also in {other}.</strong> {isOn ? 'This mod wins, because it comes later. You can change the order afterwards.' : 'That mod is off now.'}</span></li>)}
          {programs.length > 0 && <li data-warns><Icon name="warning" /><span><strong>Holds {programs.length === 1 ? 'a program or script' : `${programs.length} programs or scripts`}:</strong> {listed([...programs.slice(0, FEW).map((path) => path.split('\\').at(-1)!), ...(programs.length > FEW ? ['others'] : [])], 'and')}. Once the game loads {programs.length === 1 ? 'it, it' : 'them, they'} can do anything on your PC, so add this only if you trust where it comes from.</span></li>}
          {picked.installer && <li data-warns><Icon name="warning" /><span><strong>Made for an installer with choices, which the app could not read.</strong> It adds all files as they are, which is often not right for such a mod. See its page for how to add it by hand.</span></li>}
          {picked.plugin && <li><Icon name="info" /><span>It has a plugin that you may also have to turn on in the game or its launcher.</span></li>}
        </ul>

        <section>
          <h3>What goes where <span className="muted">{sizeLine(plan.total, picked.bytes)}</span></h3>
          <ul className="mod-files" tabIndex={0} aria-label="Files of the mod" data-busy={busy || undefined}>
            {plan.files.map(({ path, replaces }) => <li key={path}><span>{path}</span>{replaces && <span className="badge">Replaces</span>}</li>)}
            {rest > 0 && <li className="muted">and {rest.toLocaleString('en')} more</li>}
          </ul>
        </section>
      </div>
    </Dialog>
  )
}

/** After an update, only the user can know which files are the right ones. */
export function ChangedFiles({ files, onChoose, onClose }: { files: string[]; onChoose: (how: IfChanged) => void; onClose: () => void }) {
  const [how, setHow] = useState<IfChanged>('keep')
  const [these, them] = files.length === 1 ? ['this file', 'it'] : ['these files', 'them']
  const choice = (id: IfChanged, title: string, text: string) => <label><input type="radio" name="changed" checked={how === id} onChange={() => setHow(id)} /><span><strong>{title}</strong><span className="muted">{text}</span></span></label>
  return (
    <Dialog title={files.length === 1 ? '1 file has changed' : `${files.length} files have changed`} confirm="Go on" onClose={onClose} onConfirm={() => onChoose(how)}>
      <div className="paragraphs">
        <p>Something else changed {these} after the app put {them} in the game. Most often that is an update of the game.</p>
        <ul className="mod-files" tabIndex={0} aria-label="Changed files">{files.map((path) => <li key={path}><span>{path}</span></li>)}</ul>
        <div className="mod-choices" role="radiogroup" aria-label="What to do">
          {choice('keep', `Leave ${these} as ${files.length === 1 ? 'it is' : 'they are'}`, 'Best after an update. Everything else changes as you asked.')}
          {choice('replace', `Change ${them} anyway`, 'The app keeps a copy of what is there now.')}
        </div>
      </div>
    </Dialog>
  )
}
