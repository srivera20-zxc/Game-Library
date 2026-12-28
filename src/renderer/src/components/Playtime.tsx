import { useState } from 'react'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { gameCount } from '../format'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Part, Switch } from './SettingsParts'

interface Props {
  api: LibraryApi
  snapshot: LibrarySnapshot
  pending: ReadonlySet<string>
  run: Run
}

export function Playtime({ api, snapshot, pending, run }: Props) {
  const [asking, setAsking] = useState(false)
  const { settings, countedGames = 0 } = snapshot
  return (
    <>
      <Switch id="countPlaytime" label="Count hours for games whose store does not" help="For games that you start with Play in this app." words="playtime time played" more="For example Game Pass games, and Steam games without a key. When the store gives its own hours, those are shown instead." checked={settings.countPlaytime !== false} disabled={pending.has('countPlaytime')} onChange={(countPlaytime) => run('countPlaytime', () => api.updateSettings({ countPlaytime }))} />
      {countedGames > 0 && (
        <Part words="delete counted hours clear reset" className="under">
          <div className="switch-row">
            <p>The app has counted for {gameCount(countedGames)}. The numbers stay on this PC.</p>
            <button type="button" className="button" disabled={pending.has('clearPlaytime')} onClick={() => setAsking(true)}>Delete counted hours</button>
          </div>
        </Part>
      )}
      {asking && (
        <Dialog title="Delete counted hours?" confirm="Delete" danger onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); void run('clearPlaytime', () => api.clearPlaytime(), 'The counted hours were deleted.') }}>
          <p>This deletes the hours and last played dates that this app counted for {gameCount(countedGames)}. It cannot be undone. Numbers from the stores stay.</p>
        </Dialog>
      )}
    </>
  )
}
