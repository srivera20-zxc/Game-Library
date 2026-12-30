import { useEffect, useState } from 'react'
import type { Game, LibraryApi } from '../../../shared/types'
import { Dialog } from './Dialog'

/** Asks the game to close, or ends it. `forced`: the user already chose to end it. */
export function CloseGame({ game, running, forced = false, api, onClose }: { game: Game; running: boolean; forced?: boolean; api: Pick<LibraryApi, 'closeGame'>; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // It may also close by itself, while this is open.
  useEffect(() => {
    if (!running) onClose()
  }, [running, onClose])
  const [force, setForce] = useState(forced)
  const close = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    const result = await api.closeGame(game.id, force).catch(() => ({ ok: false as const, error: 'The app could not close the game.' }))
    setBusy(false)
    if (result.ok) onClose()
    else {
      setError(result.error)
      setForce(true)
    }
  }
  return (
    <Dialog title={`${game.title} is open`} confirm={busy ? 'Closing' : force ? 'Force quit' : 'Close game'} cancel={busy ? 'Hide' : 'Keep playing'} danger={force} error={busy ? undefined : error} aside={!force && !busy && <button type="button" className="link danger-link" onClick={() => setForce(true)}>Force quit</button>}
      onConfirm={() => void close()} onClose={onClose}>
      <p>{force ? 'Force quit ends it at once, as Task Manager does. Anything the game has not saved is lost.' : 'Do you want to close it? Save first, because the game may not do that by itself.'}</p>
    </Dialog>
  )
}
