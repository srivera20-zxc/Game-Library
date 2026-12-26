import type { LibraryApi, LibrarySnapshot, Result } from '../../../shared/types'
import type { Run } from '../useLibrary'

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  run: Run
}

export function Startup({ api, snapshot, pending, run }: Props) {
  const { settings, startsWithWindows } = snapshot
  const row = (id: string, label: string, help: string, checked: boolean, change: (on: boolean) => Promise<Result>, disabled = false) => (
    <div className="switch-row">
      <div>
        <label htmlFor={id}>{label}</label>
        <p id={`${id}-help`}>{help}</p>
      </div>
      <input type="checkbox" role="switch" id={id} aria-describedby={`${id}-help`} checked={checked} disabled={disabled || pending.has(id)} onChange={(event) => run(id, () => change(event.target.checked))} />
    </div>
  )
  return (
    <section className="card switches" aria-labelledby="startup-title">
      {startsWithWindows !== undefined && (
        <>
          {row('startWithWindows', 'Start with Windows', 'Opens the app when you sign in to Windows.', startsWithWindows, (on) => api.setStartWithWindows(on))}
          {row('startInTray', 'Start in the tray', 'When Windows starts the app, only its icon near the clock appears.', settings.startInTray !== false, (startInTray) => api.updateSettings({ startInTray }), !startsWithWindows)}
        </>
      )}
      {row('closeToTray', 'Keep running in the tray when I close the window', 'The app can then turn HDR off and count playtime after your game closes. To end it, right-click its icon near the clock and choose Quit.', settings.closeToTray !== false, (closeToTray) => api.updateSettings({ closeToTray }))}
      {row('minimiseToTray', 'Minimise to the tray', 'Takes the minimised window off the taskbar.', settings.minimiseToTray === true, (minimiseToTray) => api.updateSettings({ minimiseToTray }))}
    </section>
  )
}
