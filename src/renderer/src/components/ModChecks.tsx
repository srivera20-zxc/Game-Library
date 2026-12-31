import { useState } from 'react'
import type { ModConflict, ModProblem, OpenMods } from '../../../shared/mods'
import { useFound } from '../useFound'
import { Icon, type IconName } from './Icon'
import type { ModsApi } from './Mods'
import type { ModActions } from './OwnMods'
import { State } from './States'

interface Props {
  api: ModsApi
  gameId: string
  open: OpenMods
  locked: boolean
  actions: ModActions
}
/** Stands for all that can change what these two views say. */
const keyOf = ({ own, stuck, block, looking }: OpenMods): string => JSON.stringify([own.map(({ id, on, version, changed, needs }) => [id, on, version, changed, needs]), stuck, block, looking])

/** Which mods have the same files, and who wins. */
export function Conflicts({ api, gameId, open, locked, actions }: Props) {
  const { found, retry } = useFound(keyOf(open), () => api.readModConflicts(gameId))
  const [last, setLast] = useState(found)
  if (found && found !== last) setLast(found)
  const [all, setAll] = useState(false)
  if (!last) return <State title="Comparing the files of your mods" />
  if (!last.ok) return <State alert title="This did not work" text={last.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
  const matters = last.data.filter(({ differ }) => differ > 0)
  const rest = last.data.filter(({ differ }) => differ === 0)
  return (
    <section>
      {matters.length === 0 ? <State title="No conflicts" text={rest.length > 0 ? 'Some mods have the same files, but the files are identical, so it does not matter which mod wins.' : 'No two mods that are on have the same file.'} />
        : <><p className="muted mod-hint">These mods want to change the same files, and only one can. That is often as it should be, for example with a patch for another mod. If something looks wrong in the game, let the other one win.</p>
          <ul className="mod-pairs">{matters.map((pair) => <Pair key={`${pair.winner.id} ${pair.loser.id}`} pair={pair} locked={locked || open.block !== undefined} actions={actions} />)}</ul></>}
      {rest.length > 0 && matters.length > 0 && (all
        ? <><h2>These do not matter</h2><p className="muted mod-hint">The files are identical in both mods.</p><ul className="mod-pairs">{rest.map((pair) => <Pair key={`${pair.winner.id} ${pair.loser.id}`} pair={pair} locked actions={actions} />)}</ul></>
        : <button type="button" className="link" onClick={() => setAll(true)}>Show {rest.length} more where the files are identical</button>)}
    </section>
  )
}

function Pair({ pair: { winner, loser, total, differ, files }, locked, actions }: { pair: ModConflict; locked: boolean; actions: ModActions }) {
  const [open, setOpen] = useState(false)
  return (
    <li>
      <div className="mod-pair">
        <button type="button" className="mod-side" data-wins onClick={() => actions.open(winner.id)}><span className="muted"><Icon name="check" />Wins</span><strong>{winner.name}</strong></button>
        <button type="button" className="mod-side" onClick={() => actions.open(loser.id)}><span className="muted">Loses</span><strong>{loser.name}</strong></button>
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{differ > 0 ? (differ === 1 ? '1 file' : `${differ.toLocaleString('en')} files`) : `${total.toLocaleString('en')} identical`}</button>
        {differ > 0 && <button type="button" className="button" disabled={locked} aria-label={`Let ${loser.name} win over ${winner.name}`} onClick={() => actions.change({ do: 'win', winner: loser.id, loser: winner.id })}><Icon name="sync" />Swap</button>}
      </div>
      {open && (
        <ul className="mod-files" tabIndex={0} aria-label="Files that both have">
          {files.map(({ path, same, final }) => <li key={path}><span>{path}</span>{same ? <span className="badge">Identical</span> : final && <span className="badge" title="A third mod wins this file in the end">Used from {final}</span>}</li>)}
          {total > files.length && <li className="muted">and {(total - files.length).toLocaleString('en')} more</li>}
        </ul>
      )}
    </li>
  )
}

const ICONS: Record<ModProblem['kind'], IconName> = { stuck: 'warning', blocked: 'shield', changed: 'warning', copy: 'drive', need: 'puzzle', older: 'clock', unused: 'layers', folders: 'folder', plugins: 'list' }

/** Looks for what is wrong with the mods of a game. */
export function Health({ api, gameId, open, locked, actions, onGet, onPlugins, onLook }: Props & { onGet: (items: { modId: number; fileId?: number; name: string }[]) => void; onPlugins: () => void; onLook: () => void }) {
  const [round, setRound] = useState(0)
  const { found, retry } = useFound(`${round} ${keyOf(open)}`, () => api.checkModHealth(gameId))
  const [last, setLast] = useState(found)
  if (found && found !== last) setLast(found)
  if (!last) return <State title="Checking your mods" text="The app compares every file, looks for mods that are missing, and changes nothing." />
  if (!last.ok) return <State alert title="This did not work" text={last.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
  const { problems, mods, files } = last.data
  const again = <button type="button" className="button" disabled={!found} onClick={() => setRound(round + 1)}><Icon name="sync" />{found ? 'Check again' : 'Checking'}</button>
  const fix = (one: ModProblem) => {
    if (!one.fix) return
    if ('change' in one.fix) actions.change(one.fix.change)
    else if ('get' in one.fix) onGet(one.fix.get)
    else if ('mod' in one.fix) actions.open(one.fix.mod)
    else if (one.fix.open === 'plugins') onPlugins()
    else onLook()
  }
  const missing = [...new Map(problems.flatMap(({ kind, fix: way }) => (kind === 'need' && way && 'get' in way ? way.get : [])).map((one) => [one.modId, one])).values()]
  if (problems.length === 0) return <State title="Everything looks good" text={`${mods === 1 ? '1 mod' : `${mods} mods`} with ${files.toLocaleString('en')} files checked.`}>{again}</State>
  return (
    <section>
      <div className="mod-head"><h2>{problems.length === 1 ? '1 thing to look at' : `${problems.length} things to look at`}</h2>{missing.length > 1 && !open.block && <button type="button" className="button" onClick={() => onGet(missing)}>Get all {missing.length} missing mods</button>}{again}</div>
      <ul className="mod-problems">
        {problems.map((one) => (
          <li key={one.id}>
            <Icon name={ICONS[one.kind]} />
            <div>
              <h3>{one.title}</h3>
              <p>{one.text}</p>
              {one.items && <details className="fallback"><summary>{one.items.length === 1 ? 'Show it' : `Show ${one.items.length}`}</summary><ul className="mod-files" tabIndex={0} aria-label={one.title}>{one.items.map((item) => <li key={item}><span>{item}</span></li>)}</ul></details>}
            </div>
            {one.fix && <button type="button" className="button" disabled={'change' in one.fix && locked} onClick={() => fix(one)}>{one.fix.label}</button>}
          </li>
        ))}
      </ul>
      <p className="muted mod-more">{mods === 1 ? '1 mod' : `${mods} mods`} with {files.toLocaleString('en')} files checked. The app changes something only when you choose it here.</p>
    </section>
  )
}
