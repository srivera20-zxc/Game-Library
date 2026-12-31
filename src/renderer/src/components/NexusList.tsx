import { useEffect, useMemo, useRef, useState } from 'react'
import type { NexusFacets, NexusGame, NexusMod, NexusPage, NexusState } from '../../../shared/nexus'
import type { OwnMod } from '../../../shared/mods'
import type { Found } from '../../../shared/deals'
import { formatSince, formatSize, modCount } from '../format'
import { clearNexus, nexusChips, type ModLayout, type NexusView } from '../mods-view'
import { useSettled } from '../useFound'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import type { ModsApi } from './Mods'
import { Categories, NexusBar } from './NexusFilters'
import { State } from './States'

const count = (n: number): string => n.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 1 })

export const Numbers = ({ downloads, likes, at, bytes }: { downloads: number; likes: number; at: string; bytes?: number | undefined }) => (
  <span className="nexus-numbers"><span title={`${downloads.toLocaleString('en')} downloads`}><Icon name="installed" />{count(downloads)}</span><span title={`Liked by ${likes.toLocaleString('en')}`}><Icon name="heart" />{count(likes)}</span>{bytes !== undefined && <span>{formatSize(bytes)}</span>}<span>{at}</span></span>
)

/** The page works without its pictures. */
export function Picture({ url, large }: { url: string | undefined; large?: boolean }) {
  const [failed, setFailed] = useState<string>()
  return <span className={`art ${large ? 'large' : ''}`}>{url && failed !== url ? <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(url)} /> : <Icon name="puzzle" />}</span>
}

/** Page after page. Without a key it asks nothing. */
export function usePages<T extends { next?: number }>(key: string | undefined, ask: (page: number) => Promise<Found<T>>) {
  const [state, setState] = useState<{ key?: string | undefined; pages: T[]; error?: string; loading: boolean }>({ pages: [], loading: true })
  const latest = useRef(key)
  latest.current = key
  const load = async (page: number, before: T[]) => {
    if (key === undefined) return
    setState({ key, pages: before, loading: true })
    const found = await ask(page).catch(() => ({ ok: false as const, error: 'Something went wrong. Try again.' }))
    if (latest.current !== key) return
    setState(found.ok ? { key, pages: [...before, found.data], loading: false } : { key, pages: before, loading: false, error: found.error })
  }
  useEffect(() => void load(0, []), [key])
  const { pages, error, loading } = state.key === key ? state : { pages: [], error: undefined, loading: true }
  const next = pages.at(-1)?.next
  return { pages, error, loading, retry: () => void load(next ?? 0, pages), ...(next !== undefined && { more: () => void load(next, pages) }) }
}

/** For lists that the app keeps itself. */
function facetsOf(mods: NexusMod[]): NexusFacets {
  const tally = (names: string[]) => [...names.reduce((all, name) => all.set(name, (all.get(name) ?? 0) + 1), new Map<string, number>())].map(([name, n]) => ({ name, count: n }))
  return { categories: tally(mods.flatMap(({ category }) => category ?? [])).sort((a, b) => a.name.localeCompare(b.name)), tags: tally(mods.flatMap(({ tags }) => tags ?? [])), languages: [] }
}

const FROM = { all: 'All mods', saved: 'Saved for later', recent: 'Recently viewed', collections: 'Collections' }
export const Froms = ({ view, onView, saved, game, onOther }: { view: NexusView; onView: (view: NexusView) => void; saved: number; game: NexusGame; onOther: () => void }) => (
  <div className="nexus-from">
    <div className="segmented words" role="group" aria-label="Which mods">{(Object.entries(FROM) as [NexusView['from'], string][]).map(([id, text]) => <button key={id} type="button" aria-pressed={view.from === id} onClick={() => onView({ ...view, from: id })}>{text}{id === 'saved' && saved > 0 && <span className="nav-count">{saved}</span>}</button>)}</div>
    <p className="muted nexus-game">{game.name} <button type="button" className="link" onClick={onOther}>Not the right game?</button></p>
  </div>
)

interface Props {
  api: ModsApi
  nexus: NexusState
  gameId: string
  game: NexusGame
  own: OwnMod[]
  view: NexusView
  onView: (view: NexusView) => void
  layout: ModLayout
  onLayout: (layout: ModLayout) => void
  now: number
  run: Run
  onOpen: (modId: number) => void
  onSettings: () => void
}

export function ModList({ api, nexus, gameId, game, own, view, onView, layout, onLayout, now, run, onOpen, onSettings }: Props) {
  const settled = useSettled(view.search.trim())
  const search = view.search.trim() === '' ? '' : settled
  const isIn = nexus.account === 'free' || nexus.account === 'premium'
  const needsKey = view.sort === 'trending' && view.from === 'all' && !isIn
  const [seed, setSeed] = useState(1)
  const saved = useMemo(() => new Set(nexus.saved[gameId]), [nexus.saved, gameId])
  const { collectionSort: _, turned, from, ...rest } = view
  const query = { ...rest, search, from: from === 'collections' ? ('all' as const) : from, ...(turned && { turned: true as const }), ...(view.sort === 'random' && { seed }) }
  // What is saved shows at once when it changes. A list of the site has no need for that.
  const { pages, error, loading, more, retry } = usePages<NexusPage>(needsKey ? undefined : JSON.stringify([query, nexus.adult, from === 'saved' && nexus.saved[gameId]]), (page) => api.findNexusMods(gameId, { ...query, page }))
  // A list can move between two pages, so one mod could come twice.
  const mods = useMemo(() => [...new Map(pages.flatMap((page) => page.mods).map((mod) => [mod.modId, mod])).values()], [pages])
  // The choices stay while the next answer is on its way.
  const [facets, setFacets] = useState<NexusFacets>()
  useEffect(() => { if (pages[0]) setFacets(pages[0].facets ?? facetsOf(pages[0].mods)) }, [pages[0]])
  const total = pages[0]?.total
  const have = useMemo(() => new Set(own.flatMap(({ nexus: page }) => (page?.domain === game.domain ? [page.modId] : []))), [own, game.domain])
  const isFiltered = nexusChips(view).length > 0
  const save = (mod: NexusMod) => void run(`save:${mod.modId}`, () => api.changeNexus({ do: 'save', gameId, modId: mod.modId, on: !saved.has(mod.modId) }))
  const empty = view.from === 'saved' && !isFiltered && !search ? ['Nothing is saved for later', 'Choose the star on a mod to keep it here.'] : view.from === 'recent' && !isFiltered && !search ? ['You have not looked at a mod yet', 'The mods whose page you open show here. The list stays on this PC.'] : ['No mods found', isFiltered ? 'Take a filter away, or try other words.' : search ? 'Try other or fewer words from the name of the mod.' : 'There is nothing in this list.']
  return (
    <div className="nexus-browse">
      <aside className="nexus-side" aria-label="Categories"><Categories {...{ view, onView, facets }} /></aside>
      <div className="nexus-main">
        <NexusBar {...{ view, onView, facets, layout, onLayout }} onAgain={setSeed} />
        {!needsKey && total !== undefined && <p className="muted nexus-total" role="status">{modCount(total)}{view.from === 'recent' && total > 0 && !isFiltered && <> <button type="button" className="link" onClick={() => void run('forgetRecent', () => api.changeNexus({ do: 'forgetRecent', gameId })).then((ok) => { if (ok) onView({ ...view, from: 'all' }) })}>Clear this list</button></>}</p>}
        {needsKey ? <State title="Trending mods need your key" text="Nexus Mods shows this list only to apps with a key. The other lists work without one."><button type="button" className="button primary" onClick={onSettings}>Add a key in Settings</button></State>
          : error && mods.length === 0 ? <State alert title="The mods could not be loaded" text={error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
          : loading && mods.length === 0 ? <ul className="deal-grid" role="status" aria-label="Looking for mods">{Array.from({ length: 12 }, (_, i) => <li key={i} className="deal"><span className="art waiting" /><span className="line waiting" /><span className="line short waiting" /></li>)}</ul>
          : mods.length === 0 ? <State title={empty[0]!} text={empty[1]}>{(isFiltered || search) && <button type="button" className="button" onClick={() => onView({ ...clearNexus(view), search: '' })}>Clear all</button>}</State>
          : <ul className={layout === 'grid' ? 'deal-grid nexus-grid' : 'nexus-rows'}>{mods.map((mod) => (
            <li key={mod.modId}>
              {layout === 'grid' ? <ModCard mod={mod} has={have.has(mod.modId)} now={now} onOpen={() => onOpen(mod.modId)} /> : <ModLine mod={mod} has={have.has(mod.modId)} now={now} onOpen={() => onOpen(mod.modId)} />}
              <button type="button" className="icon-button nexus-save" aria-pressed={saved.has(mod.modId)} aria-label={saved.has(mod.modId) ? `Take ${mod.name} out of Saved for later` : `Save ${mod.name} for later`} title={saved.has(mod.modId) ? 'Saved for later' : 'Save for later'} onClick={() => save(mod)}><Icon name="star" /></button>
            </li>
          ))}</ul>}
        {mods.length > 0 && (
          <div className="deal-end">
            {error && <p role="alert">{error}</p>}
            {more && <button type="button" className="button" disabled={loading} onClick={more}>{loading ? 'Loading' : 'Show more'}</button>}
            <p>Mods from Nexus Mods, made by its members.{!nexus.adult && ' Mods for adults only are hidden.'}</p>
          </div>
        )}
      </div>
    </div>
  )
}

interface CardProps {
  mod: NexusMod
  has: boolean
  now: number
  onOpen: () => void
}
const Badges = ({ mod, has }: Pick<CardProps, 'mod' | 'has'>) => ((has || mod.adult) ? <span className="nexus-badges">{has && <span className="have owned"><Icon name="check" />Added</span>}{mod.adult && <span className="have">Adults only</span>}</span> : null)

const ModCard = ({ mod, has, now, onOpen }: CardProps) => (
  <button type="button" className="deal nexus-card" onClick={onOpen}>
    <Picture url={mod.pictureUrl} />
    <Badges {...{ mod, has }} />
    <span className="deal-title" title={mod.name}>{mod.name}</span>
    <span className="deal-meta">{[mod.author && `by ${mod.author}`, mod.category].filter(Boolean).join(', ')}</span>
    <span className="nexus-summary">{mod.summary}</span>
    <Numbers downloads={mod.downloads} likes={mod.endorsements} at={formatSince(mod.updatedAt, now)} />
  </button>
)
const ModLine = ({ mod, has, now, onOpen }: CardProps) => (
  <button type="button" className="nexus-line" onClick={onOpen}>
    <Picture url={mod.pictureUrl} />
    <span className="nexus-line-words">
      <span className="deal-title" title={mod.name}>{mod.name}</span>
      <span className="muted">{[mod.author && `by ${mod.author}`, mod.category, mod.version && `version ${mod.version}`].filter(Boolean).join(', ')}</span>
      <span className="nexus-line-summary">{mod.summary}</span>
    </span>
    <Badges {...{ mod, has }} />
    <Numbers downloads={mod.downloads} likes={mod.endorsements} bytes={mod.bytes} at={formatSince(mod.updatedAt, now)} />
  </button>
)
