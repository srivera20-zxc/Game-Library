import { useState } from 'react'
import { COLLECTION_SORTS, type CollectionSort, type NexusCollection, type NexusState, type QueueItem } from '../../../shared/nexus'
import { formatDate, formatSince, formatSize, modCount } from '../format'
import type { NexusView } from '../mods-view'
import { useFound, useSettled } from '../useFound'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { BackButton, SearchBox } from './ModParts'
import type { ModsApi } from './Mods'
import { Numbers, Picture, usePages } from './NexusList'
import { useBack } from './OwnModView'
import { State } from './States'

/** Mods that somebody put together, with their pages. */
export function CollectionList({ api, nexus, gameId, now, view, onView, onOpen }: { api: ModsApi; nexus: NexusState; gameId: string; now: number; view: NexusView; onView: (view: NexusView) => void; onOpen: (one: NexusCollection) => void }) {
  const settled = useSettled(view.search.trim())
  const search = view.search.trim() === '' ? '' : settled
  const { pages, error, loading, more, retry } = usePages(JSON.stringify([search, view.collectionSort, nexus.adult]), (page) => api.findNexusCollections(gameId, { search, sort: view.collectionSort, page }))
  const collections = [...new Map(pages.flatMap((page) => page.collections).map((one) => [one.slug, one])).values()]
  return (
    <>
      <div className="mod-bar"><div className="deal-bar">
        <SearchBox label="Search collections by name" value={view.search} onChange={(text) => onView({ ...view, search: text })} />
        <select aria-label="Sort by" value={view.collectionSort} onChange={({ target }) => onView({ ...view, collectionSort: target.value as CollectionSort })}>{Object.entries(COLLECTION_SORTS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
      </div></div>
      {error && collections.length === 0 ? <State alert title="The collections could not be loaded" text={error}><button type="button" className="button primary" onClick={retry}>Try again</button></State>
        : loading && collections.length === 0 ? <State title="Looking for collections" />
        : collections.length === 0 ? <State title="No collections found" text={search ? 'Try other or fewer words.' : 'Nobody has made one for this game.'} />
        : <ul className="deal-grid nexus-grid">{collections.map((one) => <li key={one.slug}><Card one={one} now={now} onOpen={() => onOpen(one)} /></li>)}</ul>}
      {collections.length > 0 && <div className="deal-end">{error && <p role="alert">{error}</p>}{more && <button type="button" className="button" disabled={loading} onClick={more}>{loading ? 'Loading' : 'Show more'}</button>}</div>}
    </>
  )
}

const Card = ({ one, now, onOpen }: { one: NexusCollection; now: number; onOpen: () => void }) => (
  <button type="button" className="deal nexus-card" onClick={onOpen}>
    <Picture url={one.pictureUrl} />
    {one.adult && <span className="nexus-badges"><span className="have">Adults only</span></span>}
    <span className="deal-title" title={one.name}>{one.name}</span>
    <span className="deal-meta">{[one.author && `by ${one.author}`, modCount(one.mods), one.rating && `${one.rating.value}% liked it`].filter(Boolean).join(', ')}</span>
    <span className="nexus-summary">{one.summary}</span>
    <Numbers downloads={one.downloads} likes={one.endorsements} at={formatSince(one.updatedAt, now)} />
  </button>
)

/** What is in a collection. Its mods come one by one, with the checks that every mod has. */
export function CollectionPage({ api, gameId, one: { slug, ...one }, canAdd, own, run, onBack, onMod, onGet }: { api: ModsApi; gameId: string; one: NexusCollection; canAdd: boolean; /** Changes when the user's mods do. */ own: string; run: Run; onBack: () => void; onMod: (modId: number) => void; onGet: (items: QueueItem[]) => void }) {
  const back = useBack(onBack)
  const { found, retry } = useFound(`${slug} ${own}`, () => api.readNexusCollection(gameId, slug))
  const [chosen, setChosen] = useState<ReadonlySet<number>>()
  const data = found?.ok ? found.data : undefined
  const free = data?.mods.filter(({ have, gone }) => !have && !gone) ?? []
  // The ones that are not optional, until the user chooses.
  const picks = chosen ?? new Set(free.filter(({ optional }) => !optional).map(({ fileId }) => fileId))
  const wanted = free.filter(({ fileId }) => picks.has(fileId))
  const turn = (fileId: number) => { const next = new Set(picks); if (!next.delete(fileId)) next.add(fileId); setChosen(next) }
  const bytes = wanted.reduce((sum, one) => sum + (one.bytes ?? 0), 0)
  return (
    <article className="nexus-page">
      <div className="nexus-bar"><BackButton label="Collections" buttonRef={back} onClick={onBack} /><span className="toolbar-gap" /><button type="button" className="button" onClick={() => void run('nexusLink', () => api.openNexusLink({ to: 'collection', gameId, slug }))}>Open on Nexus Mods<Icon name="open" /></button></div>
      <header className="nexus-top nexus-collection">
        <Picture url={one.pictureUrl} large />
        <div>
          <h2>{one.name}</h2>
          <p className="muted">{[one.author && `by ${one.author}`, one.rating && `${one.rating.value}% of ${one.rating.count.toLocaleString('en')} liked it`, `${one.downloads.toLocaleString('en')} downloads`, `updated ${formatDate(one.updatedAt)}`].filter(Boolean).join(', ')}</p>
          <p>{one.summary}</p>
        </div>
      </header>
      {!found ? <State title="Loading the collection" /> : !data ? <State alert title="This did not work" text={found.ok ? undefined : found.error}><button type="button" className="button primary" onClick={retry}>Try again</button></State> : (
        <>
          <section>
            <div className="mod-head">
              <h2>Mods in it <span className="muted">{data.mods.length}</span></h2>
              {free.length > 0 && <button type="button" className="button compact" onClick={() => setChosen(new Set(wanted.length === free.length ? [] : free.map(({ fileId }) => fileId)))}>{wanted.length === free.length ? 'Choose none' : 'Choose all'}</button>}
              <button type="button" className="button primary" disabled={!canAdd || wanted.length === 0} onClick={() => onGet(wanted.map(({ modId, fileId, name }) => ({ modId, fileId, name })))}><Icon name="plus" />{free.length === 0 ? 'You have all of them' : `Get ${modCount(wanted.length)}`}{bytes > 0 && ` (${formatSize(bytes)})`}</button>
            </div>
            <p className="muted mod-hint">The app gets them one after another and shows for each what it changes. Settings that the author made for a collection do not come with it, so some may need another order.{data.gameVersions.length > 0 && ` Made for version ${data.gameVersions.join(', ')} of the game.`}</p>
            <ul className="mod-list nexus-in">
              {data.mods.map((one) => (
                <li key={one.fileId} data-off={one.gone}>
                  {one.have ? <Icon name="check" /> : <input type="checkbox" aria-label={`Get ${one.name}`} checked={picks.has(one.fileId) && !one.gone} disabled={one.gone || !canAdd} onChange={() => turn(one.fileId)} />}
                  <button type="button" className="mod-words" onClick={() => onMod(one.modId)}><span className="deal-title">{one.name}</span><span className="muted">{[one.author && `by ${one.author}`, one.version && `version ${one.version}`, one.bytes && formatSize(one.bytes), one.category].filter(Boolean).join(', ')}</span></button>
                  {one.optional && <span className="badge">Optional</span>}
                  {one.gone ? <span className="badge">Not available any more</span> : one.have === 'mod' ? <span className="muted" title="You have this mod with another file or version">Another version added</span> : one.have && <span className="muted">Added</span>}
                </li>
              ))}
            </ul>
          </section>
          {data.elsewhere.length > 0 && <section><h2>Not on Nexus Mods</h2><p className="muted mod-hint">The app cannot get these. The page of the collection says where they are.</p><ul className="mod-names">{data.elsewhere.map(({ name, optional }) => <li key={name}><Icon name="open" /><span>{name}{optional && <span className="muted"> (optional)</span>}</span></li>)}</ul></section>}
          {data.words && <section><h2>From its author</h2><p className="nexus-plain">{data.words}</p></section>}
        </>
      )}
    </article>
  )
}
