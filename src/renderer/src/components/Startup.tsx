import type { LibraryApi, LibrarySnapshot, Result } from '../../../shared/types'
import type { Run } from '../useLibrary'
import { Switch } from './SettingsParts'

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  run: Run
}

export function Startup({ api, snapshot, pending, run }: Props) {
  const { settings, startsWithWindows } = snapshot
  const row = (id: string, label: string, help: string, checked: boolean, change: (on: boolean) => Promise<Result>, more: { more?: string; under?: boolean; disabled?: boolean } = {}) =>
    <Switch {...{ id, label, help, checked }} {...more} disabled={more.disabled === true || pending.has(id)} onChange={(on) => run(id, () => change(on))} />
  return (
    <>
      {startsWithWindows !== undefined && (
        <>
          {row('startWithWindows', 'Start with Windows', 'Opens the app when you sign in to Windows.', startsWithWindows, (on) => api.setStartWithWindows(on))}
          {row('startInTray', 'Start in the tray', 'Only the icon near the clock appears.', settings.startInTray !== false, (startInTray) => api.updateSettings({ startInTray }), { under: true, disabled: !startsWithWindows })}
        </>
      )}
      {row('closeToTray', 'Keep running when I close the window', 'The app stays in the tray, near the clock.', settings.closeToTray !== false, (closeToTray) => api.updateSettings({ closeToTray }), { more: 'It can then turn HDR off and count playtime after your game closes. To end it, right-click its icon near the clock and choose Quit.' })}
      {row('minimiseToTray', 'Minimise to the tray', 'Takes the minimised window off the taskbar.', settings.minimiseToTray === true, (minimiseToTray) => api.updateSettings({ minimiseToTray }))}
    </>
  )
}
