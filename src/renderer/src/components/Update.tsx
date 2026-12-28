import type { AppUpdate, LibraryApi, LibrarySnapshot } from '../../../shared/types'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'

/** What is new in the next version, and the way to it. */
export function UpdateDialog({ update, version, playing, onUpdate, onClose }: { update: AppUpdate; version: string | undefined; playing: boolean; onUpdate: () => void; onClose: () => void }) {
  const { progress } = update
  const busy = progress !== undefined
  return (
    <Dialog title={`Version ${update.version} is available`} confirm={busy ? 'Hide' : update.problem ? 'Try again' : 'Update now'} readOnly={busy} error={update.problem} onConfirm={busy ? onClose : onUpdate} onClose={onClose}>
      {update.changes.length > 0 && <section className="release"><ul>{update.changes.map((change) => <li key={change}>{change}</li>)}</ul></section>}
      {busy
        ? <div className="update-progress"><progress aria-label="Download" value={progress} /><p role="status">{progress < 1 ? `Downloading, ${Math.round(progress * 100)}%` : 'Installing. The app closes and opens again.'}</p></div>
        : <p>{version && `You have version ${version}. `}The app downloads the update, closes for a moment and opens again. Your library and settings stay.{playing && ' A game is open now. It keeps running, but the overlay goes away for a moment and the app may come to the front.'}</p>}
    </Dialog>
  )
}

export function Updates({ api, snapshot, pending, run, onUpdate }: { api: LibraryApi; snapshot: LibrarySnapshot; pending: ReadonlySet<string>; run: Run; onUpdate: () => void }) {
  const { update, settings } = snapshot
  return (
    <section className="card switches" aria-label="Updates">
      <div className="switch-row">
        <div>
          <label htmlFor="checkUpdates">Look for updates by itself</label>
          <p id="checkUpdates-help">Asks GitHub once a day for a new version. Nothing is installed until you choose it.</p>
        </div>
        <input type="checkbox" role="switch" id="checkUpdates" aria-describedby="checkUpdates-help" checked={settings.checkUpdates !== false} disabled={pending.has('checkUpdates')} onChange={(event) => { const checkUpdates = event.target.checked; run('checkUpdates', () => api.updateSettings({ checkUpdates })) }} />
      </div>
      <div className="update-actions">
        {update
          ? <button type="button" className="button primary" onClick={onUpdate}>Update to {update.version}</button>
          : <button type="button" className="button" disabled={pending.has('checkForUpdate')} onClick={() => run('checkForUpdate', () => api.checkForUpdate())}>{pending.has('checkForUpdate') ? 'Looking' : 'Check for updates'}</button>}
      </div>
    </section>
  )
}
