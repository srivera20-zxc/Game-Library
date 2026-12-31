import { useState } from 'react'
import type { NexusCategory, NexusCollection, NexusDetails, NexusFile, NexusGame, NexusState, QueueItem, TextBlock } from '../../../shared/nexus'
import type { OwnMod } from '../../../shared/mods'
import { formatDate, formatSize, modCount } from '../format'
import { clearNexus, type ModLayout, type NexusView } from '../mods-view'
import { useFound, useSettled } from '../useFound'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import type { ModsApi } from './Mods'
import { CollectionList, CollectionPage } from './NexusCollections'
import { Froms, ModList, Picture } from './NexusList'
import { Changes } from './NexusParts'
import { useBack } from './OwnModView'
import { State } from './States'

/** Where the user is among the mods of one game, kept while another tab shows. A number is a mod, and words are a collection. */
export function useNexusPlace() {
  const [path, setPath] = useState<(number | string)[]>([])
  const [collection, setCollection] = useState<NexusCollection>()
  return {
    /** The one that was opened last. Its page does not say its name. */
    collection, openCollection: (one: NexusCollection) => { setCollection(one); setPath([one.slug]) },
    at: path.at(-1),
    /** Without one, back to the list. */
    open: (one: number | string | undefined) => setPath((now) => (one === undefined ? [] : now.at(-1) === one ? now : [...now, one])),
    back: () => setPath((now) => now.slice(0, -1))
  }
}
type Place = ReturnType<typeof useNexusPlace>

interface Props {
  api: ModsApi
  nexus: NexusState
  gameId: string
  title: string
  own: OwnMod[]
  place: Place
  view: NexusView
  onView: (view: NexusView) => void
  layout: ModLayout
  onLayout: (layout: ModLayout) => void
  canAdd: boolean
  now: number
  pending: ReadonlySet<string>
  run: Run
  onGet: (items: QueueItem[]) => void
  onSettings: () => void
}

export function NexusBrowser(props: Props) {
  const { api, nexus, gameId, title, place, view, onView, own, run } = props
  const [chosen, setChosen] = useState(0)
  const { found, retry } = useFound(`game:${chosen}`, () => api.matchNexusGame(gameId))
  const [picks, setPicks] = useState(false)
  if (!found) return <State title="Looking for this game on Nexus Mods" />
  if (!found.ok) return <State alert title="This did not work" text={found.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
  const { game, others } = found.data
  const choose = (next: NexusGame) => void run('nexusGame', () => api.changeNexus({ do: 'game', gameId, game: next })).then((ok) => { if (ok) { place.open(undefined); setPicks(false); setChosen(chosen + 1) } })
  if (!game || picks) return <ChooseGame api={api} title={title} others={others} now={game} onChoose={choose} onCancel={game && (() => setPicks(false))} />
  const { at } = place
  if (typeof at === 'number') return <ModPage key={at} {...props} modId={at} />
  if (typeof at === 'string' && place.collection) return <CollectionPage key={at} {...{ api, gameId, run }} one={place.collection} canAdd={props.canAdd} own={own.map(({ nexus: page }) => page?.fileId).join()} onBack={place.back} onMod={place.open} onGet={props.onGet} />
  return (
    <>
      <Froms {...{ view, onView, game }} saved={nexus.saved[gameId]?.length ?? 0} onOther={() => setPicks(true)} />
      {view.from === 'collections' ? <CollectionList {...{ api, nexus, gameId, view, onView }} now={props.now} onOpen={place.openCollection} /> : <ModList key={game.domain} {...props} game={game} onOpen={place.open} />}
    </>
  )
}

function ChooseGame({ api, title, others, now, onChoose, onCancel }: { api: ModsApi; title: string; others: NexusGame[]; now: NexusGame | undefined; onChoose: (game: NexusGame) => void; onCancel: (() => void) | undefined }) {
  const [text, setText] = useState('')
  const wanted = useSettled(text.trim())
  const { found } = useFound(wanted || undefined, () => api.findNexusGames(wanted))
  const games = wanted ? (found?.ok ? found.data : []) : others
  return (
    <section className="nexus-choose">
      <h2>Which game is this on Nexus Mods?</h2>
      <p className="muted">{now ? `Now it is ${now.name}.` : others.length > 0 ? `The app is not sure what ${title} is called there.` : `The app did not find ${title} there. Not every game has mods.`}</p>
      <div className="deal-bar">
        <div className="search"><Icon name="search" /><input type="text" autoFocus aria-label="Search games on Nexus Mods" placeholder="Search games on Nexus Mods" maxLength={100} spellCheck={false} value={text} onChange={({ target }) => setText(target.value)} /></div>
        {onCancel && <button type="button" className="button" onClick={onCancel}>Cancel</button>}
      </div>
      {wanted && !found && <p role="status">Looking</p>}
      {wanted && found && (found.ok ? games.length === 0 && <p role="status">No game there is called that.</p> : <p role="alert">{found.error}</p>)}
      <ul className="mod-games">{games.map((game) => <li key={game.id}><button type="button" className="mod-game" onClick={() => onChoose(game)}><span className="mod-game-words"><span className="deal-title">{game.name}</span><span className="muted">{modCount(game.mods)}</span></span><Icon name="chevron" /></button></li>)}</ul>
    </section>
  )
}

const CATEGORIES: [NexusCategory[], string][] = [[['main'], 'Main files'], [['update'], 'Updates'], [['optional'], 'Optional files'], [['other'], 'Other files'], [['old', 'archived'], 'Old files']]

function ModPage(props: Props & { modId: number }) {
  const { api, nexus, gameId, own, place, view, onView, onGet, canAdd, pending, run, modId } = props
  const { found, retry } = useFound(`${modId}:${nexus.adult}`, () => api.readNexusMod(gameId, modId))
  const back = useBack(place.back)
  const mod = found?.ok ? found.data : undefined
  const mine = own.filter((one) => one.nexus?.modId === modId)
  const load = (file: NexusFile) => void run('nexusDownload', () => api.downloadNexus(gameId, modId, file.fileId))
  const isSaved = nexus.saved[gameId]?.includes(modId) ?? false
  /** Only this filter, for the whole list. */
  const only = (patch: Partial<NexusView>) => { onView({ ...clearNexus(view), search: '', from: 'all', ...patch }); place.open(undefined) }
  const direct = nexus.account === 'premium' || (mod?.direct === true && nexus.account === 'free')
  return (
    <article className="nexus-page">
      <div className="nexus-bar">
        <button ref={back} type="button" className="button" onClick={place.back}><Icon name="chevron" className="left" />Back</button>
        <span className="toolbar-gap" />
        {mod && <button type="button" className="button" aria-pressed={isSaved} disabled={pending.has('nexusSave')} onClick={() => void run('nexusSave', () => api.changeNexus({ do: 'save', gameId, modId, on: !isSaved }))}><Icon name="star" />{isSaved ? 'Saved for later' : 'Save for later'}</button>}
        <button type="button" className="button" title="Opens its page in your browser" onClick={() => void run('nexusLink', () => api.openNexusLink({ to: 'mod', gameId, modId }))}>Open on Nexus Mods<Icon name="open" /></button>
      </div>
      {!found ? <State title="Loading the mod" /> : !mod ? <State alert title="This did not work" text={found.ok ? undefined : found.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State> : (
        <>
          <header className="nexus-top">
            <Picture url={mod.largeUrl ?? mod.pictureUrl} large />
            <div>
              <h2>{mod.name}</h2>
              <p className="muted">{mod.author && `by ${mod.author}`}{mod.uploader && `, uploaded by ${mod.uploader}`}{(mod.uploader || mod.author) && <> <button type="button" className="link" onClick={() => only({ author: mod.uploader || mod.author, sort: 'likes' })}>More from this author</button></>}</p>
              <p>{mod.summary}</p>
              <dl>
                {([['Version', mod.version], ['Downloads', mod.downloads.toLocaleString('en')], ['Liked by', mod.endorsements.toLocaleString('en')], ['Updated', formatDate(mod.updatedAt)], ['First version', formatDate(mod.createdAt)], ['Size', mod.bytes !== undefined && formatSize(mod.bytes)]] as const).map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
              </dl>
              {(mod.category || (mod.tags?.length ?? 0) > 0) && (
                <div className="chip-choice" role="group" aria-label="Category and tags">
                  {mod.category && <button type="button" className="chip nexus-chip-main" title={`All mods in ${mod.category}`} onClick={() => only({ categories: [mod.category!] })}><Icon name="tag" /><span>{mod.category}</span></button>}
                  {mod.tags?.map((tag) => <button key={tag} type="button" className="chip" title={`All mods with ${tag}`} onClick={() => only({ tags: [tag] })}><span>{tag}</span></button>)}
                </div>
              )}
              {mine.length > 0 && <p className="have owned"><Icon name="check" />You have {mine.map((one) => (one.version ? `version ${one.version}` : one.name)).join(' and ')}</p>}
              {mod.adult && <p className="have">Adults only</p>}
            </div>
          </header>
          {mod.closed && <p className="old">This mod is not available any more. Its author or Nexus Mods took it down.</p>}
          <Needs mod={mod} own={own} canAdd={canAdd} queued={nexus.queue.concat(nexus.downloads.map((one) => ({ ...one, name: one.mod }))).filter((one) => one.gameId === gameId).map((one) => one.modId)} onOpen={place.open} onGet={onGet} />
          <section>
            <h2>Files</h2>
            {!canAdd ? <p className="muted">The app cannot add mods to this game now. Your mods says why.</p>
              : <p className="muted">{direct ? 'After the download, the app shows what goes where before it changes the game.' : 'Nexus Mods asks for a click on its site for each file. The app opens the right page in your browser. Afterwards it shows what goes where before it changes the game.'}</p>}
            {mod.files.length === 0 && <p>There are no files.</p>}
            {CATEGORIES.map(([ids, label]) => <Files key={label} label={label} old={ids.includes('old')} files={mod.files.filter(({ category }) => ids.includes(category))} mine={mine} disabled={!canAdd || mod.closed === true || pending.has('nexusDownload')} direct={direct} loads={nexus.downloads.filter((one) => one.gameId === gameId).map(({ fileId }) => fileId)} onLoad={load} />)}
          </section>
          {mod.changes.length > 0 && <details className="fallback"><summary>What changed</summary>{mod.changes.map(({ version, lines }) => <div key={version}><h3>{version}</h3><Changes lines={lines} /></div>)}</details>}
          <section><h2>About this mod</h2><Words blocks={mod.description} /></section>
        </>
      )}
    </article>
  )
}

function Needs({ mod: { needs, expansions }, own, canAdd, queued, onOpen, onGet }: { mod: NexusDetails; own: OwnMod[]; canAdd: boolean; queued: number[]; onOpen: (modId: number) => void; onGet: (items: QueueItem[]) => void }) {
  if (needs.length + expansions.length === 0) return null
  const missing = [...new Map(needs.flatMap(({ modId, name }) => (modId !== undefined && !queued.includes(modId) && !own.some((one) => one.nexus?.modId === modId) ? [[modId, { modId, name }] as const] : []))).values()]
  return (
    <section>
      <div className="mod-head"><h2>What it needs</h2>{missing.length > 1 && <button type="button" className="button" disabled={!canAdd} title="The app gets them one after another" onClick={() => onGet(missing)}><Icon name="plus" />Get all needed mods ({missing.length})</button>}</div>
      <ul className="nexus-needs">
        {expansions.map((name) => <li key={name}><Icon name="extras" /><span><strong>{name}</strong><span className="muted">An expansion of the game</span></span></li>)}
        {needs.map(({ name, notes, modId }, i) => {
          const mine = own.find((one) => modId !== undefined && one.nexus?.modId === modId)
          const has = mine !== undefined
          return (
            <li key={i}>
              <Icon name={has ? 'check' : 'puzzle'} />
              <span><strong>{name}</strong>{(notes || modId === undefined) && <span className="muted">{notes ?? 'Not from here. See the page of the mod.'}</span>}</span>
              {mine ? <span className="have owned"><Icon name="check" />{mine.on ? 'You have it' : 'You have it, off'}</span> : modId !== undefined && queued.includes(modId) ? <span className="muted">In the list</span> : modId !== undefined && <button type="button" className="button" disabled={!canAdd} aria-label={`Get ${name}`} onClick={() => onGet([{ modId, name }])}>Get it</button>}
              {modId !== undefined && <button type="button" className="button" aria-label={`Show ${name}`} onClick={() => onOpen(modId)}>Show</button>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Files({ label, old, files, mine, disabled, direct, loads, onLoad }: { label: string; old: boolean; files: NexusFile[]; mine: OwnMod[]; disabled: boolean; direct: boolean; loads: number[]; onLoad: (file: NexusFile) => void }) {
  if (files.length === 0) return null
  const list = (
    <ul className="nexus-files">
      {files.map((file) => {
        const has = mine.some((one) => one.nexus?.fileId === file.fileId)
        const busy = loads.includes(file.fileId)
        return (
          <li key={file.fileId}>
            <div>
              <strong>{file.name}</strong>
              <span className="muted">{[file.version && `Version ${file.version}`, file.bytes && formatSize(file.bytes), formatDate(file.at)].filter(Boolean).join(', ')}</span>
              {file.description.length > 0 && <Words blocks={file.description} />}
              {file.unsupported && <span className="muted">The app can open only .zip, .7z and .rar files.</span>}
            </div>
            {has && <span className="have owned"><Icon name="check" />Added</span>}
            {!file.unsupported && <button type="button" className="button" aria-label={`Download ${file.name} ${file.version}`} disabled={disabled || busy} onClick={() => onLoad(file)}>{busy ? 'In the list' : direct ? 'Download' : <>Get it<Icon name="open" /></>}</button>}
          </li>
        )
      })}
    </ul>
  )
  if (old) return <details className="fallback"><summary>{label} ({files.length})</summary>{list}</details>
  return <><h3>{label}</h3>{list}</>
}

const FEW_BLOCKS = 14
/** Only words, whatever the author wrote. */
function Words({ blocks }: { blocks: TextBlock[] }) {
  const [all, setAll] = useState(false)
  const shown = all ? blocks : blocks.slice(0, FEW_BLOCKS)
  if (blocks.length === 0) return <p className="muted">The author wrote nothing here.</p>
  return (
    <div className="nexus-words">
      {shown.map(({ kind, text }, i) => (kind === 'title' ? <h3 key={i}>{text}</h3> : kind === 'item' ? <p key={i} className="item">{text}</p> : <p key={i}>{text}</p>))}
      {blocks.length > FEW_BLOCKS && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</button>}
    </div>
  )
}
