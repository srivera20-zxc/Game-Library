import { useEffect, useState } from 'react'
import type { Leftover, LeftoverKind, Leftovers as Found } from '../../../shared/storage'
import type { LibraryApi } from '../../../shared/types'
import { formatSize, itemCount } from '../format'
import type { Run } from '../useLibrary'
import { Dialog } from './Dialog'
import { Icon, type IconName } from './Icon'
import { State } from './States'

const KINDS: { kind: LeftoverKind; title: string; text: string; icon: IconName }[] = [
  { kind: 'shaders', title: 'Shader caches', icon: 'automatic', text: 'Steam made these for games that are not installed any more. If you install a game again, Steam makes them again.' },
  { kind: 'download', title: 'Unfinished downloads', icon: 'installed', text: 'Parts of downloads for games that Steam does not have installed. A new download starts from the beginning.' },
  { kind: 'folder', title: 'Game folders that Steam does not use', icon: 'folder', text: 'They are where Steam keeps its games, but no installed game uses them. They can hold mods, saves or settings of yours, so look inside before you choose one.' }
]

interface Props {
  leftovers: Found | undefined
  /** Measuring waits for a game to close, or for the user. */
  waiting: boolean
  stopped: boolean
  api: Pick<LibraryApi, 'findLeftovers' | 'openLeftover' | 'removeLeftovers'>
  pending: ReadonlySet<string>
  run: Run
}

export function Leftovers({ leftovers, waiting, stopped, api, pending, run }: Props) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [asking, setAsking] = useState(false)
  const look = () => void run('findLeftovers', () => api.findLeftovers())
  // Once, by itself. It only reads.
  useEffect(() => { if (!leftovers) look() }, [])
  const items = leftovers?.items ?? []
  const picked = items.filter(({ id }) => chosen.has(id))
  const removing = pending.has('removeLeftovers')
  const choose = (ids: string[], on: boolean) => setChosen((old) => new Set(on ? [...old, ...ids] : [...old].filter((id) => !ids.includes(id))))
  const remove = () => {
    setAsking(false)
    void run('removeLeftovers', () => api.removeLeftovers(picked.map(({ id }) => id))).then((ok) => { if (ok) setChosen(new Set()) })
  }
  const looking = !leftovers || leftovers.state === 'looking'

  if (looking && items.length === 0) return pending.has('findLeftovers') || looking ? <State title="Looking for leftovers" text="This only reads Steam’s folders. Nothing is changed." /> : null
  const again = <button type="button" className="button" disabled={looking || removing} onClick={look}><Icon name="sync" />{looking ? 'Looking' : 'Look again'}</button>
  const problems = leftovers!.problems
  if (items.length === 0) {
    return (
      <>
        <Problems all={problems} />
        <State title={leftovers!.libraries === 0 ? 'Nothing was searched' : 'No leftovers found'} text={leftovers!.libraries === 0 ? 'This looks in the folders of Steam. No Steam library could be read on this PC.' : problems.length > 0 ? 'Nothing was found in the folders that could be searched.' : 'Every game folder, shader cache and download in your Steam libraries belongs to an installed game.'}>{again}</State>
      </>
    )
  }
  return (
    <>
      <div className="deal-bar">
        <p>Files that Steam left behind. <span className="muted">Nothing goes away until you choose it.</span></p>
        <span className="toolbar-gap" />
        {again}
      </div>
      <Problems all={problems} />
      {KINDS.map(({ kind, title, text, icon }) => {
        const own = items.filter((item) => item.kind === kind)
        const free = own.filter(({ bytes }) => bytes !== undefined).map(({ id }) => id)
        const all = free.length > 0 && free.every((id) => chosen.has(id))
        return own.length > 0 && (
          <section key={kind} className="leftover-kind">
            <div className="leftover-head">
              <h2><Icon name={icon} />{title}</h2>
              {/* Not for folders: each of those needs a look first. */}
              {kind !== 'folder' && own.length > 1 && <button type="button" className="link" disabled={free.length === 0 || removing} onClick={() => choose(free, !all)}>{all ? 'Clear all' : 'Select all'}</button>}
            </div>
            <p className="muted">{text}</p>
            <ul className="leftovers">
              {own.map((item) => <LeftoverRow key={item.id} item={item} waiting={waiting || stopped} checked={chosen.has(item.id)} disabled={removing} onCheck={(on) => choose([item.id], on)} onOpen={() => void run('openLeftover', () => api.openLeftover(item.id))} />)}
            </ul>
          </section>
        )
      })}
      {(picked.length > 0 || removing) && (
        <div className="leftover-bar" role="status">
          <p><strong>{removing ? 'Moving to the Recycle Bin' : `${itemCount(picked.length)}, ${sizeOf(picked)}`}</strong></p>
          <span className="toolbar-gap" />
          {!removing && <button type="button" className="button" onClick={() => setChosen(new Set())}>Clear</button>}
          <button type="button" className="button danger" disabled={removing || looking} onClick={() => setAsking(true)}>Move to Recycle Bin</button>
        </div>
      )}
      {asking && picked.length > 0 && <RemoveDialog items={picked} onConfirm={remove} onClose={() => setAsking(false)} />}
    </>
  )
}

const sizeOf = (items: Leftover[]): string => formatSize(items.reduce((sum, { bytes = 0 }) => sum + bytes, 0))

const Problems = ({ all }: { all: string[] }) => <>{all.map((text) => <p key={text} className="old" role="status">{text}</p>)}</>

function LeftoverRow({ item: { name, path, bytes, unreadable, usedOn, mods }, waiting, checked, disabled, onCheck, onOpen }: { item: Leftover; waiting: boolean; checked: boolean; disabled: boolean; onCheck: (on: boolean) => void; onOpen: () => void }) {
  return (
    <li data-chosen={checked || undefined}>
      <label>
        <input type="checkbox" checked={checked} disabled={disabled || bytes === undefined} onChange={({ target }) => onCheck(target.checked)} />
        <span className="leftover-words">
          <span className="deal-title">{name}</span>
          <span className="muted leftover-path" title={path}>{path}</span>
          {usedOn && <span className="muted">Steam uses the copy on {usedOn}:</span>}
          {mods && <span>{mods === 1 ? '1 mod' : `${mods} mods`} from Game Library {mods === 1 ? 'is' : 'are'} on here. The Mods page keeps {mods === 1 ? 'its' : 'their'} files, also after you remove this folder.</span>}
          {unreadable && <span className="leftover-stays">Windows does not let the app read all of it, so it stays.</span>}
        </span>
      </label>
      <strong className="choice-size">{bytes !== undefined ? formatSize(bytes) : unreadable ? '' : <span className="muted">{waiting ? 'No size yet' : 'Measuring'}</span>}</strong>
      <button type="button" className="button" aria-label={`Look inside ${name}`} onClick={onOpen}>Look inside</button>
    </li>
  )
}

function RemoveDialog({ items, onConfirm, onClose }: { items: Leftover[]; onConfirm: () => void; onClose: () => void }) {
  const folders = items.filter(({ kind }) => kind === 'folder').length
  return (
    <Dialog danger title={`Move ${itemCount(items.length)} to the Recycle Bin?`} confirm="Move to Recycle Bin" onConfirm={onConfirm} onClose={onClose}>
      <ul className="removals">
        {items.map(({ id, name, kind, letter, bytes }) => <li key={id}><span>{name}<small className="muted">{kind === 'folder' ? 'Game folder' : kind === 'shaders' ? 'Shader cache' : 'Download'} on {letter}:</small></span><span>{formatSize(bytes)}</span></li>)}
        <li className="removals-total"><span>Total</span><span>{sizeOf(items)}</span></li>
      </ul>
      {folders > 0 && <p className="removals-warning"><Icon name="warning" /><span>{folders === 1 ? 'The game folder' : 'The game folders'} can hold mods, saves or settings. Look inside first if you are not sure.</span></p>}
      <p>You can put them back from the Recycle Bin. The space is free once you empty it. If the bin gets full, Windows deletes the oldest things in it.</p>
    </Dialog>
  )
}
