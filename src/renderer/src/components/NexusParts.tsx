import { useState } from 'react'
import type { NexusDownload, NexusQueued, NexusState, NexusUpdate } from '../../../shared/nexus'
import type { OwnMod, PickedMod } from '../../../shared/mods'
import { formatDate, formatSize } from '../format'
import { useFound } from '../useFound'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import type { ModsApi } from './Mods'

interface Shared {
  api: ModsApi
  gameId: string
  run: Run
}

/** Files that are on their way, or here and not added yet. */
export function NexusDownloads({ api, nexus, gameId, pending, run, onPicked, onSettings }: Shared & { nexus: NexusState; pending: ReadonlySet<string>; onPicked: (picked: PickedMod | undefined) => void; onSettings: () => void }) {
  const mine = nexus.downloads.filter((one) => one.gameId === gameId)
  if (mine.length === 0) return null
  const busy = pending.has('pickMod') || pending.has('mods')
  const pick = (id: string, choose: boolean) => void run('pickMod', async () => {
    const answer = await api.pickNexus(id, choose)
    if (answer.ok) onPicked(answer.picked)
    return answer
  })
  return (
    <section className="nexus-loads" aria-label="Downloads">
      <h2>Downloads <span className="muted">{mine.length}</span></h2>
      <ul>
        {mine.map((one) => (
          <li key={one.id} data-step={one.step}>
            <Icon name={one.step === 'failed' ? 'warning' : one.step === 'ready' ? 'check' : one.step === 'site' ? 'open' : 'installed'} />
            <div className="mod-words">
              <span className="deal-title" title={one.file}>{one.mod}{one.version && <span className="muted"> {one.version}</span>}</span>
              <Progress one={one} takesLinks={nexus.links?.on === true && (nexus.account === 'free' || nexus.account === 'premium')} canTake={nexus.links !== undefined} onSettings={onSettings} />
            </div>
            {one.step === 'site' && <button type="button" className="button" disabled={busy} onClick={() => pick(one.id, true)}>Choose the file</button>}
            {(one.step === 'site' || one.step === 'failed') && <button type="button" className="button" disabled={pending.has(`retry:${one.id}`)} onClick={() => void run(`retry:${one.id}`, () => api.retryNexus(one.id))}>{one.step === 'site' ? 'Open the page' : 'Try again'}</button>}
            {one.step === 'ready' && <button type="button" className="button primary" disabled={busy} onClick={() => pick(one.id, false)}>{pending.has('pickMod') ? 'Reading the file' : one.updates ? 'Update' : 'Add'}</button>}
            <button type="button" className="icon-button" aria-label={one.step === 'loading' || one.step === 'link' ? `Cancel the download of ${one.mod}` : `Take ${one.mod} off this list`} title={one.step === 'loading' || one.step === 'link' ? 'Cancel' : 'Take off this list'} disabled={busy} onClick={() => void run(`cancel:${one.id}`, () => api.changeNexus({ do: 'cancel', id: one.id }))}><Icon name="close" /></button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function Progress({ one, takesLinks, canTake, onSettings }: { one: NexusDownload; takesLinks: boolean; canTake: boolean; onSettings: () => void }) {
  switch (one.step) {
    case 'site':
      return <span className="muted nexus-wrap">{takesLinks ? 'On the page in your browser, click Slow download. The file then comes here by itself.' : <>Download the file in your browser, and then choose it here.{canTake && <> With a key, it can come here by itself. <button type="button" className="link" onClick={onSettings}>Settings</button></>}</>}</span>
    case 'link':
      return <span className="muted">Waiting for Nexus Mods</span>
    case 'loading':
      return (
        <>
          <progress aria-label={`Download of ${one.mod}`} max={one.total ?? 1} {...(one.total !== undefined && { value: one.done })} />
          <span className="muted">{formatSize(one.done)}{one.total !== undefined && ` of ${formatSize(one.total)}`}{one.speed ? `, ${formatSize(one.speed)} a second` : ''}</span>
        </>
      )
    case 'checking':
      return <span className="muted">Checking the file</span>
    case 'ready':
      return <span className="muted">{formatSize(one.total)}. {one.verified ? 'It is the same file that Nexus Mods has.' : 'It has the right size. Nexus Mods gave no checksum to compare.'}</span>
    case 'failed':
      return <span className="nexus-wrap" role="alert">{one.error}</span>
  }
}

const FEW_QUEUED = 5
/** Mods that wait for the one before them. */
export function NexusWaiting({ api, nexus, gameId, pending, run, onPage }: Shared & { nexus: NexusState; pending: ReadonlySet<string>; onPage: (modId: number) => void }) {
  const [all, setAll] = useState(false)
  const mine = nexus.queue.filter((one) => one.gameId === gameId)
  if (mine.length === 0) return null
  // What needs the user comes first.
  const list = [...mine.filter(({ problem }) => problem), ...mine.filter(({ problem }) => !problem)]
  const stuck = list.filter(({ problem }) => problem)
  const waits = nexus.downloads.some((one) => one.gameId === gameId)
  const change = (key: string, what: Parameters<ModsApi['changeNexus']>[0]) => void run(key, () => api.changeNexus(what))
  const row = (one: NexusQueued) => (
    <li key={one.id} data-step={one.problem ? 'failed' : undefined}>
      <Icon name={one.problem ? 'warning' : 'clock'} />
      <div className="mod-words"><span className="deal-title">{one.name}</span><span className={one.problem ? 'nexus-wrap' : 'muted'}>{one.problem ?? (one.updates ? 'Newer version, waits' : 'Waits')}</span></div>
      {one.choose ? <button type="button" className="button" onClick={() => onPage(one.modId)}>Choose a file</button> : one.problem && <button type="button" className="button" disabled={pending.has(`queue:${one.id}`)} onClick={() => change(`queue:${one.id}`, { do: 'goOn', id: one.id })}>Try again</button>}
      <button type="button" className="icon-button" aria-label={`Take ${one.name} off this list`} title="Take off this list" onClick={() => change(`queue:${one.id}`, { do: 'unqueue', gameId, id: one.id })}><Icon name="close" /></button>
    </li>
  )
  return (
    <section className="nexus-loads" aria-label="Next downloads">
      <div className="mod-head">
        <h2>Next <span className="muted">{mine.length}</span></h2>
        {nexus.paused && <button type="button" className="button primary" disabled={pending.has('queue')} onClick={() => change('queue', { do: 'goOn' })}>Go on</button>}
        <button type="button" className="button" disabled={pending.has('queue')} onClick={() => change('queue', { do: 'unqueue', gameId })}>Stop</button>
      </div>
      {nexus.paused ? <p className="old" role="alert">{nexus.paused}</p> : <p className="muted mod-hint">{waits ? 'The next one starts when the download above is added or off the list.' : stuck.length === mine.length ? 'These need you.' : 'They come one after another.'}</p>}
      <ul>{(all ? list : list.slice(0, Math.max(FEW_QUEUED, stuck.length))).map(row)}</ul>
      {list.length > FEW_QUEUED && <button type="button" className="link mod-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}
    </section>
  )
}

export const Changes = ({ lines }: { lines: string[] }) => <ul className="nexus-changes">{lines.map((text, i) => <li key={i}>{text}</li>)}</ul>

/** What is new, before anything is loaded. */
export function UpdateMod({ api, gameId, run, mod, update, premium, onClose }: Shared & { mod: OwnMod; update: NexusUpdate; premium: boolean; onClose: () => void }) {
  return (
    <Dialog title={`Update ${mod.name}?`} confirm={premium ? 'Download' : 'Open the page'} onClose={onClose} onConfirm={() => { onClose(); void run('nexusDownload', () => api.downloadNexus(gameId, mod.nexus!.modId, update.fileId, mod.id)) }}>
      <div className="paragraphs">
        <p>{mod.version && `You have version ${mod.version}. `}{update.version ? `Version ${update.version}` : 'A newer file'} is from {formatDate(update.at)}. After the download, the app shows what changes in the game, and you can go back to the version that you have.</p>
        {update.changes.length > 0 ? <><h3>What is new</h3><Changes lines={update.changes} /></> : <p className="muted">The author did not say what is new.</p>}
      </div>
    </Dialog>
  )
}

/** Says which file on Nexus Mods a mod is, so that the app can look for newer ones. */
export function FindSource({ api, gameId, pending, run, mod, onClose }: Shared & { pending: ReadonlySet<string>; mod: OwnMod; onClose: () => void }) {
  const { found, retry } = useFound('origins', () => api.findNexusOrigins(gameId, mod.id))
  const all = found?.ok ? found.data : []
  const [page, setPage] = useState<number>()
  const [file, setFile] = useState<number>()
  const chosen = all.find(({ modId }) => modId === page) ?? all[0]
  // Those from a search come without their files.
  const more = useFound(chosen && chosen.files.length === 0 ? String(chosen.modId) : undefined, () => api.readNexusMod(gameId, chosen!.modId))
  const files = chosen?.files.length ? chosen.files : more.found?.ok ? more.found.data.files : []
  const fileId = files.find((one) => one.fileId === file)?.fileId ?? chosen?.fileId ?? files[0]?.fileId
  const save = () => {
    if (!chosen || !fileId) return found?.ok === false ? retry() : onClose()
    onClose()
    void run('nexusLink', () => api.changeNexus({ do: 'link', gameId, mod: mod.id, to: { modId: chosen.modId, fileId } }), `${mod.name} is linked to its page.`)
  }
  return (
    <Dialog title={`Where is ${mod.name} from?`} confirm={found?.ok === false ? 'Try again' : chosen ? 'Link' : 'Close'} readOnly={found?.ok === true && !chosen} error={found?.ok === false ? found.error : more.found?.ok === false ? more.found.error : undefined} onClose={onClose} onConfirm={save}>
      <div className="paragraphs">
        {!found && <p role="status">Looking on Nexus Mods</p>}
        {found?.ok && !chosen && <p>Nothing on Nexus Mods looks like this mod.</p>}
        {chosen && (
          <>
            <p>{all.length === 1 && chosen.sure ? 'This is the same file.' : 'Check that this is the right page and file. The app then says when there is a newer version. Nothing in the game changes.'}</p>
            <label className="field">Page<select data-autofocus value={chosen.modId} onChange={({ target }) => { setPage(Number(target.value)); setFile(undefined) }}>{all.map((one) => <option key={one.modId} value={one.modId}>{one.mod}</option>)}</select></label>
            <label className="field">Your file<select value={fileId ?? ''} disabled={files.length === 0 || pending.has('nexusLink')} onChange={({ target }) => setFile(Number(target.value))}>{files.length === 0 && <option value="">Looking</option>}{files.map((one) => <option key={one.fileId} value={one.fileId}>{one.name} {one.version} ({formatDate(one.at)})</option>)}</select></label>
          </>
        )}
      </div>
    </Dialog>
  )
}
