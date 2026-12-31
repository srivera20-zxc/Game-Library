import { useEffect, useMemo, useRef, useState } from 'react'
import { NEXUS_LISTS, type NexusCategory, type NexusDetails, type NexusFile, type NexusGame, type NexusList, type NexusMod, type NexusPage, type NexusState, type TextBlock } from '../../../shared/nexus'
import type { OwnMod } from '../../../shared/mods'
import { formatDate, formatSince, formatSize, modCount } from '../format'
import { useFound, useSettled } from '../useFound'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import type { ModsApi } from './Mods'
import { Changes } from './NexusParts'
import { State } from './States'

/** Where the user is in the mods of one game, kept while another tab shows. */
export function useNexusPlace() {
  const [list, setList] = useState<NexusList>('popular')
  const [text, setText] = useState('')
  const [path, setPath] = useState<number[]>([])
  return {
    list, text, setList, setText,
    mod: path.at(-1),
    /** Without a mod, back to the list. */
    open: (mod: number | undefined) => setPath((now) => (mod === undefined ? [] : now.at(-1) === mod ? now : [...now, mod])),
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
  canAdd: boolean
  now: number
  pending: ReadonlySet<string>
  run: Run
  onSettings: () => void
}

const count = (n: number): string => n.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 1 })

export function NexusBrowser(props: Props) {
  const { api, gameId, title, place } = props
  const [chosen, setChosen] = useState(0)
  const { found, retry } = useFound(`game:${chosen}`, () => api.matchNexusGame(gameId))
  const [picks, setPicks] = useState(false)
  if (!found) return <State title="Looking for this game on Nexus Mods" />
  if (!found.ok) return <State alert title="This did not work" text={found.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
  const { game, others } = found.data
  const choose = (next: NexusGame) => void props.run('nexusGame', () => api.changeNexus({ do: 'game', gameId, game: next })).then((ok) => { if (ok) { place.open(undefined); setPicks(false); setChosen(chosen + 1) } })
  if (!game || picks) return <ChooseGame api={api} title={title} others={others} now={game} onChoose={choose} onCancel={game && (() => setPicks(false))} />
  if (place.mod !== undefined) return <ModPage key={place.mod} {...props} modId={place.mod} />
  return <ModList key={game.domain} {...props} game={game} onOther={() => setPicks(true)} />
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

function ModList({ api, nexus, gameId, own, place, now, game, onOther, onSettings }: Props & { game: NexusGame; onOther: () => void }) {
  const { list, text, setList, setText } = place
  const settled = useSettled(text.trim())
  const search = text.trim() === '' ? '' : settled
  const isIn = nexus.account === 'free' || nexus.account === 'premium'
  const needsKey = list === 'trending' && !search && !isIn
  const { mods, total, error, loading, more, retry } = useMods(api, gameId, needsKey ? undefined : { list, search }, nexus.adult)
  const box = useRef<HTMLInputElement>(null)
  const have = useMemo(() => new Set(own.flatMap(({ nexus: from }) => (from?.domain === game.domain ? [from.modId] : []))), [own, game.domain])
  return (
    <>
      <div className="deal-bar">
        <div className="search">
          <Icon name="search" />
          <input ref={box} type="text" className="settings-search" aria-label="Search mods by name" placeholder="Search mods by name" maxLength={100} spellCheck={false} value={text} onChange={({ target }) => setText(target.value)}
            onKeyDown={(event) => { if (event.key === 'Escape' && text) { event.preventDefault(); setText('') } }} />
          {text && <button type="button" className="icon-button" aria-label="Clear search" title="Clear" onClick={() => { setText(''); box.current?.focus() }}><Icon name="close" /></button>}
        </div>
        {!search && <div className="segmented words" role="group" aria-label="Which mods">{(Object.entries(NEXUS_LISTS) as [NexusList, string][]).map(([id, label]) => <button key={id} type="button" aria-pressed={list === id} onClick={() => setList(id)}>{label}</button>)}</div>}
        <p className="muted nexus-game">{search && total !== undefined && `${modCount(total)} for `}{game.name} <button type="button" className="link" onClick={onOther}>Not the right game?</button></p>
      </div>
      {needsKey ? <State title="Trending mods need your key" text="Nexus Mods shows this list only to apps with a key. The other lists work without one."><button type="button" className="button primary" onClick={onSettings}>Add a key in Settings</button></State>
        : error && mods.length === 0 ? <State alert title="The mods could not be loaded" text={error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
        : loading && mods.length === 0 ? <ul className="deal-grid" role="status" aria-label="Looking for mods">{Array.from({ length: 12 }, (_, i) => <li key={i} className="deal"><span className="art waiting" /><span className="line waiting" /><span className="line short waiting" /></li>)}</ul>
        : mods.length === 0 ? <State title="No mods found" text={search ? 'Try other or fewer words from the name of the mod.' : 'There is nothing in this list.'} />
        : <ul className="deal-grid nexus-grid">{mods.map((mod) => <li key={mod.modId}><ModCard mod={mod} has={have.has(mod.modId)} now={now} onOpen={() => place.open(mod.modId)} /></li>)}</ul>}
      {mods.length > 0 && (
        <div className="deal-end">
          {error && <p role="alert">{error}</p>}
          {more && <button type="button" className="button" disabled={loading} onClick={more}>{loading ? 'Loading' : 'Show more'}</button>}
          <p>Mods from Nexus Mods, made by its members.{!nexus.adult && ' Mods for adults only are hidden.'}</p>
        </div>
      )}
    </>
  )
}

/** Page after page. Without a query it asks nothing. */
function useMods(api: ModsApi, gameId: string, query: { list: NexusList; search: string } | undefined, adult: boolean) {
  const key = query && JSON.stringify([query, adult])
  const [state, setState] = useState<{ key?: string | undefined; pages: NexusPage[]; error?: string; loading: boolean }>({ pages: [], loading: true })
  const latest = useRef(key)
  latest.current = key
  const load = async (page: number, before: NexusPage[]) => {
    if (!query) return
    setState({ key, pages: before, loading: true })
    const found = await api.findNexusMods(gameId, { ...query, page }).catch(() => ({ ok: false as const, error: 'Something went wrong. Try again.' }))
    if (latest.current !== key) return
    setState(found.ok ? { key, pages: [...before, found.data], loading: false } : { key, pages: before, loading: false, error: found.error })
  }
  useEffect(() => void load(0, []), [key])
  const { pages, error, loading } = state.key === key ? state : { pages: [], error: undefined, loading: true }
  const next = pages.at(-1)?.next
  // A list can move between two pages, so one mod could come twice.
  const mods = [...new Map(pages.flatMap((page) => page.mods).map((mod) => [mod.modId, mod])).values()]
  return { mods, total: pages[0]?.total, error, loading, retry: () => void load(next ?? 0, pages), ...(next !== undefined && { more: () => void load(next, pages) }) }
}

/** The page works without its pictures. */
function Picture({ url, large }: { url: string | undefined; large?: boolean }) {
  const [failed, setFailed] = useState<string>()
  return <span className={`art ${large ? 'large' : ''}`}>{url && failed !== url ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(url)} /> : <Icon name="puzzle" />}</span>
}

function ModCard({ mod, has, now, onOpen }: { mod: NexusMod; has: boolean; now: number; onOpen: () => void }) {
  return (
    <button type="button" className="deal nexus-card" onClick={onOpen}>
      <Picture url={mod.pictureUrl} />
      {(has || mod.adult) && <span className="nexus-badges">{has && <span className="have owned"><Icon name="check" />Added</span>}{mod.adult && <span className="have">Adults only</span>}</span>}
      <span className="deal-title" title={mod.name}>{mod.name}</span>
      <span className="deal-meta">{[mod.author && `by ${mod.author}`, mod.version].filter(Boolean).join(', ')}</span>
      <span className="nexus-summary">{mod.summary}</span>
      <span className="nexus-numbers"><span title={`${mod.downloads.toLocaleString('en')} downloads`}><Icon name="installed" />{count(mod.downloads)}</span><span title={`Liked by ${mod.endorsements.toLocaleString('en')}`}><Icon name="heart" />{count(mod.endorsements)}</span><span>{formatSince(mod.updatedAt, now)}</span></span>
    </button>
  )
}

const CATEGORIES: [NexusCategory[], string][] = [[['main'], 'Main files'], [['update'], 'Updates'], [['optional'], 'Optional files'], [['other'], 'Other files'], [['old', 'archived'], 'Old files']]

function ModPage(props: Props & { modId: number }) {
  const { api, nexus, gameId, own, place, canAdd, pending, run, modId } = props
  const { found, retry } = useFound(`${modId}:${nexus.adult}`, () => api.readNexusMod(gameId, modId))
  const back = useRef<HTMLButtonElement>(null)
  const goBack = useRef(place.back)
  goBack.current = place.back
  useEffect(() => {
    back.current?.focus({ focusVisible: false })
    back.current?.closest('main')?.scrollTo(0, 0)
    // One step back, and not to the list of games.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open], [role="menu"]')) return
      event.preventDefault()
      goBack.current()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const mod = found?.ok ? found.data : undefined
  const mine = own.filter((one) => one.nexus?.modId === modId)
  const load = (file: NexusFile) => void run('nexusDownload', () => api.downloadNexus(gameId, modId, file.fileId))
  const direct = nexus.account === 'premium' || (mod?.direct === true && nexus.account === 'free')
  return (
    <article className="nexus-page">
      <div className="nexus-bar">
        <button ref={back} type="button" className="button" onClick={place.back}><Icon name="chevron" className="left" />Back</button>
        <span className="toolbar-gap" />
        <button type="button" className="button" title="Opens its page in your browser" onClick={() => void run('nexusLink', () => api.openNexusLink({ to: 'mod', gameId, modId }))}>Open on Nexus Mods<Icon name="open" /></button>
      </div>
      {!found ? <State title="Loading the mod" /> : !mod ? <State alert title="This did not work" text={found.ok ? undefined : found.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State> : (
        <>
          <header className="nexus-top">
            <Picture url={mod.largeUrl ?? mod.pictureUrl} large />
            <div>
              <h2>{mod.name}</h2>
              <p className="muted">{mod.author && `by ${mod.author}`}</p>
              <p>{mod.summary}</p>
              <dl>
                {([['Version', mod.version], ['Downloads', mod.downloads.toLocaleString('en')], ['Liked by', mod.endorsements.toLocaleString('en')], ['Updated', formatDate(mod.updatedAt)], ['First version', formatDate(mod.createdAt)], ['Category', mod.category]] as const).map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}
              </dl>
              {mine.length > 0 && <p className="have owned"><Icon name="check" />You have {mine.map((one) => (one.version ? `version ${one.version}` : one.name)).join(' and ')}</p>}
              {mod.adult && <p className="have">Adults only</p>}
            </div>
          </header>
          {mod.closed && <p className="old">This mod is not available any more. Its author or Nexus Mods took it down.</p>}
          <Needs mod={mod} own={own} onOpen={place.open} />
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

function Needs({ mod: { needs, expansions }, own, onOpen }: { mod: NexusDetails; own: OwnMod[]; onOpen: (modId: number) => void }) {
  if (needs.length + expansions.length === 0) return null
  return (
    <section>
      <h2>What it needs</h2>
      <ul className="nexus-needs">
        {expansions.map((name) => <li key={name}><Icon name="extras" /><span><strong>{name}</strong><span className="muted">An expansion of the game</span></span></li>)}
        {needs.map(({ name, notes, modId }, i) => {
          const has = own.some((one) => modId !== undefined && one.nexus?.modId === modId)
          return (
            <li key={i}>
              <Icon name={has ? 'check' : 'puzzle'} />
              <span><strong>{name}</strong>{(notes || modId === undefined) && <span className="muted">{notes ?? 'Not from here. See the page of the mod.'}</span>}</span>
              {has ? <span className="muted">Added</span> : modId !== undefined && <button type="button" className="button" aria-label={`Show ${name}`} onClick={() => onOpen(modId)}>Show</button>}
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
