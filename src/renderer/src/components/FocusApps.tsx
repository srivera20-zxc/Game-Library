import { useEffect, useState } from 'react'
import { MAX_FOCUS_APPS, type FocusApp } from '../../../shared/focus'
import type { LibraryApi } from '../../../shared/types'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import { More, Part } from './SettingsParts'

/** The apps that focus mode leaves visible on a black monitor. */
export function FocusApps({ api, apps, run }: { api: LibraryApi; apps: FocusApp[]; run: Run }) {
  const [choosing, setChoosing] = useState(false)
  const save = (focusApps: FocusApp[]) => void run('focusApps', () => api.updateSettings({ focusApps }))
  return (
    <Part words="focus mode exclude keep apps visible window discord browser" className="under">
      <div className="switch-row">
        <div>
          <h3>Apps that stay visible</h3>
          <p>Only their windows show. The rest of the monitor is black.</p>
          <More>You can use them without ending the black. Move the cursor onto the black next to them to see the whole monitor. It is black again a second after the cursor is on the app or has left. Where another window is in front of the app, that place is black.</More>
        </div>
        <button type="button" className="button" onClick={() => setChoosing(true)}>Choose apps</button>
      </div>
      {apps.length > 0 && (
        <ul className="focus-apps">
          {apps.map(({ file, name }) => (
            <li key={file} className="chip" title={file}><span>{name}</span><button type="button" aria-label={`Remove ${name}`} title="Remove" onClick={() => save(apps.filter((one) => one.file !== file))}><Icon name="close" /></button></li>
          ))}
        </ul>
      )}
      {choosing && <ChooseApps api={api} apps={apps} onClose={() => setChoosing(false)} onSave={(next) => { setChoosing(false); save(next) }} />}
    </Part>
  )
}

function ChooseApps({ api, apps, onSave, onClose }: { api: LibraryApi; apps: FocusApp[]; onSave: (apps: FocusApp[]) => void; onClose: () => void }) {
  const [open, setOpen] = useState<FocusApp[] | 'failed'>()
  const [chosen, setChosen] = useState(apps)
  useEffect(() => void api.listOpenApps().then((found) => setOpen(found ?? 'failed'), () => setOpen('failed')), [api])
  const isChosen = ({ file }: FocusApp) => chosen.some((one) => one.file === file)
  // One that is closed now stays in the list.
  const all = [...apps, ...(Array.isArray(open) ? open.filter(({ file }) => !apps.some((one) => one.file === file)) : [])].sort((a, b) => a.name.localeCompare(b.name))
  return (
    <Dialog title="Apps that stay visible" confirm="Save" error={chosen.length > MAX_FOCUS_APPS ? `Choose up to ${MAX_FOCUS_APPS} apps.` : undefined} onConfirm={() => { if (chosen.length <= MAX_FOCUS_APPS) onSave(chosen) }} onClose={onClose}>
      <p role="status">{!open ? 'Looking for open apps…' : open === 'failed' ? 'The open apps could not be read. Try again.' : 'These are open now. If yours is not here, open its window and come back.'}</p>
      {all.length > 0 && (
        <div className="focus-choices">
          {all.map((app) => (
            <label key={app.file} className="check"><input type="checkbox" checked={isChosen(app)} onChange={() => setChosen(isChosen(app) ? chosen.filter(({ file }) => file !== app.file) : [...chosen, app])} /><span>{app.name}</span></label>
          ))}
        </div>
      )}
    </Dialog>
  )
}
