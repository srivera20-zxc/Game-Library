import { useEffect, useState } from 'react'
import { countPlugins, masterStates, MOST_FULL, settle, withPlugin, type GamePlugin, type PluginList } from '../../../shared/plugins'
import { useOrder } from '../order'
import { fewNames } from '../mods-view'
import { useFound } from '../useFound'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { SearchBox } from './ModParts'
import type { ModsApi } from './Mods'
import { State } from './States'

const WORDS = { missing: 'is not there', off: 'is off', late: 'comes later' } as const

/** The list of plugins that the games from Bethesda keep. Nothing is written before the user saves. */
export function PluginOrder({ api, gameId, round, busy, canChange, run }: { api: ModsApi; gameId: string; /** Changes when mods did. */ round: string; busy: boolean; canChange: boolean; run: Run }) {
  const [reads, setReads] = useState(0)
  const { found } = useFound(`${reads} ${round}`, () => api.readPlugins(gameId))
  const [list, setList] = useState<PluginList>()
  const [plugins, setPlugins] = useState<GamePlugin[]>([])
  const [isNew, setIsNew] = useState(false)
  const [note, setNote] = useState<string>()
  useEffect(() => {
    if (!found?.ok) return
    setList(found.data)
    setPlugins(found.data.plugins)
    setIsNew(false)
  }, [found])
  if (found && !found.ok) return <State alert title="The plugins could not be read" text={found.error}><button type="button" className="button primary" onClick={() => setReads(reads + 1)}>Try again</button></State>
  if (!list) return <State title="Reading the plugins" />
  const change = (next: GamePlugin[], words?: string) => { setPlugins(next); setIsNew(next.some((one, i) => one.name !== list.plugins[i]?.name || one.on !== list.plugins[i]?.on)); setNote(words) }
  const write = (what: Parameters<ModsApi['changePlugins']>[1]) => void run('mods', () => api.changePlugins(gameId, what)).then(() => { setNote(undefined); setReads(reads + 1) })
  return <Editor {...{ list, plugins, change, note, isNew, busy }} canChange={canChange && list.why === undefined} onSave={() => write({ do: 'save', at: list.at, plugins: plugins.map(({ name, on }) => ({ name, on })) })} onUndo={() => write({ do: 'undo' })} onReset={() => { setPlugins(list.plugins); setIsNew(false); setNote(undefined) }} />
}

interface EditorProps {
  list: PluginList
  plugins: GamePlugin[]
  change: (plugins: GamePlugin[], words?: string) => void
  note: string | undefined
  isNew: boolean
  busy: boolean
  canChange: boolean
  onSave: () => void
  onUndo: () => void
  onReset: () => void
}
function Editor({ list, plugins, change, note, isNew, busy, canChange, onSave, onUndo, onReset }: EditorProps) {
  const [search, setSearch] = useState('')
  const [dragging, setDragging] = useState<GamePlugin[]>()
  const shown = dragging ?? plugins
  const rows = shown.map((plugin) => ({ ...plugin, id: plugin.name }))
  const back = (items: typeof rows): GamePlugin[] => items.map(({ id: _, ...plugin }) => plugin)
  const { list: ref, dragged, handle } = useOrder(rows, (items) => setDragging(back(items)), (items) => {
    const wanted = back(items)
    const next = settle(wanted)
    setDragging(undefined)
    change(next, next.some((one, i) => one !== wanted[i]) ? 'Masters come first, and each plugin after those that it needs, so the app moved it as far as it can go.' : undefined)
  })
  // Called off with Escape.
  useEffect(() => { if (!dragged) setDragging(undefined) }, [dragged])
  const states = masterStates(shown)
  const { full, light } = countPlugins(shown)
  const words = search.trim().toLowerCase()
  const isSettled = settle(plugins).every((one, i) => one === plugins[i])
  const turn = (plugin: GamePlugin, on: boolean) => {
    const missing = on ? states.get(plugin.name)!.filter(({ state }) => state === 'missing') : []
    if (missing.length > 0) return change(plugins, `${plugin.name} stays off, because ${fewNames(missing.map(({ name }) => name))} ${missing.length === 1 ? 'is' : 'are'} not in the game. The game would not start.`)
    const next = withPlugin(plugins, plugin.name, on)
    change(next.plugins, next.also.length > 0 ? (on ? `${fewNames(next.also)} ${next.also.length === 1 ? 'is' : 'are'} on too, because ${plugin.name} needs ${next.also.length === 1 ? 'it' : 'them'}.` : `${fewNames(next.also)} ${next.also.length === 1 ? 'is' : 'are'} off too, because ${next.also.length === 1 ? 'it needs' : 'they need'} ${plugin.name}.`) : undefined)
  }
  const canMove = canChange && !words && !busy
  return (
    <section className="mod-plugins">
      {list.why && <p className="old">{list.why}</p>}
      <p className="muted mod-hint">{list.game} loads these from top to bottom, and a lower one wins. {full} of {MOST_FULL} places are used{light > 0 && `, and ${light} light plugins need none`}.</p>
      <div className="deal-bar">
        <SearchBox label="Search plugins" value={search} onChange={setSearch} />
        {canChange && !isSettled && <button type="button" className="button" disabled={busy} onClick={() => change(settle(plugins))}>Put masters first</button>}
        {list.undo && !isNew && <button type="button" className="button" disabled={busy || !canChange} title="Puts the list back that was there before the last save" onClick={onUndo}><Icon name="undo" />Undo the last save</button>}
      </div>
      {note && <p className="old" role="status">{note}</p>}
      <ul ref={ref} className="mod-list mod-plugin-list">
        {rows.map((plugin, at) => {
          const wrong = plugin.on ? states.get(plugin.name)!.filter(({ state }) => state !== 'ok') : []
          if (words && !plugin.name.toLowerCase().includes(words)) return null
          return (
            <li key={plugin.id} data-off={plugin.on ? undefined : true} data-held={dragged === plugin.id || undefined}>
              {canMove && (plugin.fixed ? <span className="mod-grip" /> : <button type="button" className="icon-button ov-grip mod-grip" aria-label={`Move ${plugin.name}`} title="Drag it, or use the arrow keys" {...handle(plugin.id, at)}><Icon name="more" /></button>)}
              <input type="checkbox" role="switch" aria-label={`Load ${plugin.name}`} checked={plugin.on} disabled={!canChange || busy || plugin.fixed || plugin.gone} onChange={({ target }) => turn(plugins[at]!, target.checked)} />
              <span className="mod-place muted">{at + 1}</span>
              <span className="mod-words"><span className="deal-title">{plugin.name}</span>
                {plugin.mod && <span className="muted">From {plugin.mod}</span>}
                {wrong.map(({ name, state }) => <span key={name} className="mod-share"><Icon name="warning" />{name} {WORDS[state as keyof typeof WORDS]}</span>)}
                {plugin.unreadable && <span className="mod-share"><Icon name="warning" />This does not look like a plugin</span>}
              </span>
              {plugin.fixed && <span className="badge" title="The game loads it always, and in this place">Always on</span>}
              {plugin.gone && <span className="badge" title="It is in the list, and there is no such file">No file</span>}
              {plugin.master && !plugin.fixed && <span className="badge">Master</span>}
              {plugin.light && <span className="badge">Light</span>}
              {canMove && !plugin.fixed && (
                <span className="mod-order">
                  <button type="button" className="icon-button" aria-label={`Move ${plugin.name} up`} title="Up" onClick={() => step(at, -1)}><Icon name="arrow" className="up" /></button>
                  <button type="button" className="icon-button" aria-label={`Move ${plugin.name} down`} title="Down" onClick={() => step(at, 1)}><Icon name="arrow" /></button>
                </span>
              )}
            </li>
          )
        })}
      </ul>
      {isNew && (
        <div className="selection-bar mod-selection">
          <p role="status">The list has changed</p><span className="toolbar-gap" />
          <button type="button" className="button" disabled={busy} onClick={onReset}>Discard</button>
          <button type="button" className="button primary" disabled={busy} title="The app keeps the list from before" onClick={onSave}>Save the list</button>
        </div>
      )}
    </section>
  )
  function step(at: number, by: number) {
    const to = at + by
    if (to < 0 || to >= plugins.length) return
    const wanted = plugins.toSpliced(at, 1).toSpliced(to, 0, plugins[at]!)
    const next = settle(wanted)
    change(next, next.some((one, i) => one !== wanted[i]) ? 'It cannot go further. Masters come first, and each plugin after those that it needs.' : undefined)
  }
}
