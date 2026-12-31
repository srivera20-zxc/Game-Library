import { useEffect, useRef, useState, type ReactNode } from 'react'
import { isRefusal, MOST_SETS, type FoundMod, type IfChanged, type ImportedSet, type ModChange, type ModLink, type ModResult, type ModSet, type OwnMod, type PickedMod } from '../../../shared/mods'
import type { Picks } from '../../../shared/fomod'
import type { Game, LibrarySnapshot, Result } from '../../../shared/types'
import type { QueueItem } from '../../../shared/nexus'
import { copy } from '../copy'
import { FIRST_NEXUS, FIRST_OWN, textList, totalsOf, type ModsPrefs, type NexusView, type OwnView } from '../mods-view'
import { rowsOf } from '../saves'
import type { Run, ToastAction } from '../useLibrary'
import { Cover } from './Cover'
import { Dialog, NameDialog } from './Dialog'
import { Icon } from './Icon'
import { AddMod, ChangedFiles } from './ModDialogs'
import { Conflicts, Health } from './ModChecks'
import { BackButton } from './ModParts'
import { CategoriesDialog, CategoryDialog, checkName, CompareDialog, countConflicts, ImportDialog, ResultsDialog, SeveralDialog, Totals } from './ModSets'
import { Fomod } from './Fomod'
import { NexusBrowser, useNexusPlace } from './Nexus'
import { FindSource, NexusDownloads, NexusWaiting, UpdateMod } from './NexusParts'
import type { ModsApi } from './Mods'
import { OwnMods, type ModActions, type SeveralKind } from './OwnMods'
import { OwnModView, useBack } from './OwnModView'
import { PluginOrder } from './PluginOrder'
import { Menu, type MenuItem } from './Popup'
import { State } from './States'

interface Props {
  api: ModsApi
  snapshot: LibrarySnapshot
  gameId: string
  onBack: () => void
  onShow: (game: Game) => void
  onSettings: () => void
  pending: ReadonlySet<string>
  run: Run
  now: number
  /** A question about a link from the browser. */
  offer: ReactNode
  start: GameTab
  prefs: ModsPrefs
  onPrefs: (change: (prefs: ModsPrefs) => ModsPrefs) => void
}
export type GameTab = 'own' | 'nexus' | 'plugins'
/** What shows in Your mods: the list, or something about it. */
type View = { kind: 'list' | 'conflicts' | 'health' } | { kind: 'mod'; id: string; from: 'list' | 'conflicts' | 'health' }

type Asking =
  | { kind: 'add'; picked: PickedMod; setup?: PickedMod; picks?: Picks }
  | { kind: 'choose'; picked: PickedMod; picks?: Picks }
  | { kind: 'update' | 'source' | 'remove'; mod: OwnMod }
  | { kind: 'changed'; change: ModChange; files: string[] }
  | { kind: 'several'; what: SeveralKind; mods: OwnMod[] }
  | { kind: 'category'; mods: OwnMod[] }
  | { kind: 'results'; results: ModResult[]; note: string | undefined }
  | { kind: 'found'; mod: FoundMod; how: 'delete' | 'takeOver' }
  | { kind: 'renameSet' | 'copySet' | 'deleteSet'; set: ModSet }
  | { kind: 'compare'; first: string }
  | { kind: 'import'; set: ImportedSet }
  | { kind: 'set' | 'forget' | 'categories' }

export function ModsOfGame({ api, snapshot, gameId, onBack, onShow, onSettings, pending, run, now, offer, start, prefs, onPrefs }: Props) {
  const game = snapshot.games.find(({ id }) => id === gameId)
  const open = snapshot.mods?.open?.gameId === gameId ? snapshot.mods.open : undefined
  const work = snapshot.mods?.work?.gameId === gameId ? snapshot.mods.work : undefined
  const [asking, setAsking] = useState<Asking>()
  const [failed, setFailed] = useState<string>()
  const [tab, setTab] = useState<GameTab>(start)
  const [view, setView] = useState<View>({ kind: 'list' })
  const nexus = snapshot.nexus
  const place = useNexusPlace()
  const back = useRef<HTMLButtonElement>(null)
  const page = useRef<HTMLElement>(null)
  const look = useRef(() => {
    api.checkMods(gameId).then((result) => setFailed(result.ok ? undefined : result.error), () => setFailed('Something went wrong. Try again.'))
  })
  useEffect(() => {
    back.current?.focus({ focusVisible: false })
    look.current()
    // To offer a backup before a mod goes in.
    void api.checkSaves(gameId).catch(() => undefined)
    if (nexus) void api.checkNexusUpdates(gameId, false).catch(() => undefined)
    // The user can change mods in Steam and come back.
    window.addEventListener('focus', look.current)
    return () => window.removeEventListener('focus', look.current)
  }, [])
  const title = game?.title ?? open?.title ?? 'Mods'
  const busy = pending.has('mods') || pending.has('pickMod') || work !== undefined
  const close = () => setAsking(undefined)
  const saves = snapshot.saves && rowsOf(snapshot.saves).find((row) => row.game.id === gameId)
  const ownView = prefs.own[gameId] ?? FIRST_OWN
  const setOwnView = (next: OwnView) => onPrefs((all) => ({ ...all, own: { ...all.own, [gameId]: next } }))
  const setNexusView = (next: NexusView) => onPrefs((all) => ({ ...all, nexus: { ...all.nexus, [gameId]: next } }))

  /** Asks first when something else has changed files. */
  const change = (wanted: ModChange, ifChanged?: IfChanged) => run('mods', async (): Promise<Result & { actions?: ToastAction[] }> => {
    const answer = await api.changeMods(gameId, wanted, ifChanged)
    if (!answer.ok) {
      if (!answer.changed) return answer
      setAsking({ kind: 'changed', change: wanted, files: answer.changed })
      return { ok: true }
    }
    if (answer.results?.some(({ ok }) => !ok)) {
      setAsking({ kind: 'results', results: answer.results, note: answer.note })
      return { ok: true }
    }
    return { ok: true, ...(answer.note && { note: answer.note }), ...(answer.undo && { note: answer.note ?? 'Done.', actions: [{ label: 'Undo', onSelect: () => void change({ do: 'undo' }) }] }) }
  })
  const pick = () => void run('pickMod', async () => {
    const answer = await api.pickMod(gameId)
    if (answer.ok) show(answer.picked)
    return answer
  })
  const show = (picked: PickedMod | undefined) => { if (picked) setAsking({ kind: picked.fomod ? 'choose' : 'add', picked }) }
  const drop = () => { close(); void api.dropMod().catch(() => undefined) }
  const showPage = (modId: number) => { place.open(modId); setTab('nexus') }
  const follow = (link: ModLink) => void run('modLink', () => api.openModLink(gameId, link))
  const get = (items: QueueItem[]) => void run('nexusQueue', () => api.changeNexus({ do: 'queue', gameId, items }))
  const own = open?.own ?? []
  const byId = new Map(own.map((mod) => [mod.id, mod]))
  const linked = own.filter((mod) => mod.nexus).length
  const canAdd = open !== undefined && !open.block && !open.stuck && game?.installed === true
  const sets = open?.sets ?? []
  const current = sets.find((set) => set.current)
  const newer = nexus ? own.filter(({ id }) => nexus.updates[id]) : []
  const updateAll = (mods: OwnMod[]) => get(mods.flatMap((mod) => (mod.nexus && nexus?.updates[mod.id] ? [{ modId: mod.nexus.modId, fileId: nexus.updates[mod.id]!.fileId, name: mod.name, updates: mod.id }] : [])))
  const go = (next: View) => { setView(next); page.current?.scrollTo(0, 0) }
  const actions: ModActions = {
    change: (what) => void change(what), several: (what, mods) => setAsking({ kind: 'several', what, mods }), category: (mods) => setAsking({ kind: 'category', mods }), update: (mod) => setAsking({ kind: 'update', mod }), source: (mod) => setAsking({ kind: 'source', mod }),
    forget: (mod) => void run('nexusLink', () => api.changeNexus({ do: 'link', gameId, mod: mod.id }), `${mod.name} is no longer linked to Nexus Mods.`), page: showPage, open: (id) => go({ kind: 'mod', id, from: view.kind === 'mod' ? view.from : view.kind }), follow,
    remove: (mod) => setAsking({ kind: 'remove', mod }), found: (mod, how) => setAsking({ kind: 'found', mod, how })
  }

  const readSet = () => void run('modSet', async () => {
    const found = await api.importModSet(gameId)
    if (!found.ok) return found
    if (found.data) setAsking({ kind: 'import', set: found.data })
    return { ok: true }
  })
  const more: MenuItem[] = [
    ...(open?.undo ? [{ label: `Undo: ${open.undo}`, icon: 'undo' as const, onSelect: () => void change({ do: 'undo' }) }] : []),
    ...(own.some(({ on }) => on) ? [{ label: 'Turn all off', icon: 'power' as const, onSelect: () => void change({ do: 'allOff' }) }] : []),
    ...(nexus && linked > 0 ? [{ label: 'Look for newer versions', icon: 'sync' as const, onSelect: () => void run('nexusUpdates', () => api.checkNexusUpdates(gameId, true)) }] : []),
    ...(own.length > 0 ? [
      { label: 'Categories', icon: 'tag' as const, onSelect: () => setAsking({ kind: 'categories' }) },
      { label: 'Copy the list as text', icon: 'list' as const, onSelect: () => void run('copy', async () => (copy(textList(title, own)) ? { ok: true } : { ok: false, error: 'The list could not be copied.' }), 'The list was copied.') },
      { label: 'Open the kept files', icon: 'drive' as const, onSelect: () => follow({ to: 'kept' }) }
    ] : []),
    ...(open?.folder ? [{ label: 'Open the folder of the game', icon: 'folder' as const, onSelect: () => follow({ to: 'folder' }) }] : []),
    ...(game?.store === 'steam' ? [{ label: 'Open the Workshop in Steam', icon: 'open' as const, onSelect: () => follow({ to: 'workshop' }) }] : []),
    ...(game ? [{ label: 'Show in library', icon: 'library' as const, onSelect: () => onShow(game) }] : []),
    ...(!game?.installed && open ? [{ label: 'Remove these mods from the app', icon: 'trash' as const, onSelect: () => setAsking({ kind: 'forget' }) }] : [])
  ]
  const setMenu: MenuItem[] = [
    ...(own.length > 0 && sets.length < MOST_SETS ? [{ label: 'Save what is on as a set', icon: 'plus' as const, onSelect: () => setAsking({ kind: 'set' }) }] : []),
    ...(current ? [
      ...(current.wants.length > 0 && canAdd && nexus ? [{ label: `Get ${current.wants.length} missing`, icon: 'installed' as const, onSelect: () => get(current.wants) }] : []),
      { label: `Rename ${current.name}`, icon: 'edit' as const, onSelect: () => setAsking({ kind: 'renameSet', set: current }) },
      { label: `Duplicate ${current.name}`, icon: 'layers' as const, onSelect: () => setAsking({ kind: 'copySet', set: current }) },
      { label: `Delete ${current.name}`, icon: 'trash' as const, onSelect: () => setAsking({ kind: 'deleteSet', set: current }) }
    ] : sets.map((set) => ({ label: `Delete ${set.name}`, icon: 'trash' as const, onSelect: () => setAsking({ kind: 'deleteSet', set }) }))),
    ...(sets.length > 0 ? [{ label: 'Compare two sets', icon: 'filter' as const, onSelect: () => setAsking({ kind: 'compare', first: current?.id ?? '' }) }] : []),
    ...(own.length > 0 ? [{ label: current ? `Save ${current.name} to a file` : 'Save the list to a file', icon: 'save' as const, onSelect: () => void run('modSet', () => api.exportModSet(gameId, current?.id)) }] : []),
    ...(game?.installed && !isRefusal(open?.block) && sets.length < MOST_SETS ? [{ label: 'Add a set from a file', icon: 'folder' as const, onSelect: readSet }] : [])
  ]

  const showsNexus = tab === 'nexus' && nexus !== undefined && !isRefusal(open?.block)
  const showsPlugins = tab === 'plugins' && open?.plugins === true
  const showsOwn = !showsNexus && !showsPlugins
  const shown = view.kind === 'mod' ? byId.get(view.id) : undefined
  const isList = view.kind === 'list' || (view.kind === 'mod' && !shown)
  const totals = open && totalsOf(open, newer.length)
  const conflicts = countConflicts(own)
  const goTab = (next: GameTab) => { setTab(next); if (next === 'own') go({ kind: 'list' }) }

  return (
    <main ref={page} className="settings deals mods">
      <div className="deals-head">
        <div className="mod-title">
          <button ref={back} type="button" className="icon-button" aria-label="Back to all games" title="Back to all games" onClick={onBack}><Icon name="chevron" className="left" /></button>
          {game && <Cover game={game} titled={false} />}
          <div><h1 title={title}>{title}</h1>{totals && own.length > 0 ? <Totals {...totals} conflicts={conflicts} /> : <p className="muted">Mods</p>}</div>
          <span className="toolbar-gap" />
          {canAdd && <button type="button" className="button primary" disabled={busy} onClick={pick}><Icon name="plus" />{pending.has('pickMod') ? 'Reading the file' : 'Add a mod'}</button>}
          {more.length > 0 && <Menu label="More" items={more} />}
        </div>
        {open && ((nexus && !isRefusal(open.block)) || open.plugins) && (
          <div className="deal-tabs" role="group" aria-label="What to show">
            <button type="button" aria-pressed={showsOwn} onClick={() => goTab('own')}><Icon name="puzzle" />Your mods{newer.length > 0 && <span className="count-badge" aria-label={`${newer.length} with a newer version`}>{newer.length}</span>}</button>
            {nexus && !isRefusal(open.block) && <button type="button" aria-pressed={showsNexus} onClick={() => (showsNexus ? place.open(undefined) : goTab('nexus'))}><Icon name="installed" />Nexus Mods</button>}
            {open.plugins && <button type="button" aria-pressed={showsPlugins} onClick={() => goTab('plugins')}><Icon name="list" />Plugins</button>}
          </div>
        )}
      </div>
      <div className="deals-body">
        {offer}
        {nexus && <NexusDownloads {...{ api, nexus, gameId, pending, run, onSettings }} onPicked={show} />}
        {nexus && <NexusWaiting {...{ api, nexus, gameId, pending, run }} onPage={showPage} />}
        {showsNexus ? <NexusBrowser {...{ api, nexus, gameId, title, place, pending, run, now, onSettings, own, canAdd }} view={prefs.nexus[gameId] ?? FIRST_NEXUS} onView={setNexusView} layout={prefs.layout} onLayout={(layout) => onPrefs((all) => ({ ...all, layout }))} onGet={get} />
          : failed && !open ? <State alert title="This did not work" text={failed}><button type="button" className="button primary" onClick={() => { setFailed(undefined); look.current() }}>Try again</button></State>
          : !open || (open.looking && !open.folder && !open.block) ? <State title="Looking for mods" text="The app also checks if this game has an anti-cheat." />
          : showsPlugins ? <PluginOrder {...{ api, gameId, busy, run }} canChange={canAdd} round={own.map(({ id, on, version }) => `${id}${on}${version ?? ''}`).join()} />
          : shown && view.kind === 'mod' ? <OwnModView key={shown.id} {...{ api, gameId, open, nexus, pending, run, actions }} mod={shown} locked={busy || open.stuck !== undefined} onGet={get} onBack={() => go({ kind: view.from })} />
          : <>
            {isList && (own.length > 0 || setMenu.length > 0) && (
              <div className="mod-tools">
                {sets.length > 0 && (
                  <select aria-label="Set of mods" disabled={busy || open.stuck !== undefined} value={current?.id ?? ''} onChange={({ target }) => { if (target.value) void change({ do: 'useSet', id: target.value }) }}>
                    {!current && <option value="">Choose a set</option>}
                    {sets.map(({ id, name, on: count }) => <option key={id} value={id}>{name} ({count} on)</option>)}
                  </select>
                )}
                {setMenu.length > 0 && !busy && <Menu label="Sets" className="button" items={setMenu}><Icon name="layers" />Sets</Menu>}
                <span className="toolbar-gap" />
                {newer.length > 1 && !open.block && <button type="button" className="button" disabled={busy || pending.has('nexusQueue')} onClick={() => setAsking({ kind: 'several', what: 'update', mods: newer })}><Icon name="arrow" className="up" />Update all {newer.length}</button>}
                {own.length > 1 && <button type="button" className="button" onClick={() => go({ kind: 'conflicts' })}><Icon name="layers" />Conflicts{conflicts > 0 && <span className="muted">{conflicts}</span>}</button>}
                {(own.length > 0 || open.found.length > 0) && <button type="button" className="button" onClick={() => go({ kind: 'health' })}><Icon name="check" />Check{totals!.problems > 0 && <span className="count-badge">{totals!.problems}</span>}</button>}
              </div>
            )}
            {!isList && <Sub key={view.kind} title={view.kind === 'conflicts' ? 'Conflicts' : 'Health check'} onBack={() => go({ kind: 'list' })} />}
            {view.kind === 'conflicts' ? <Conflicts {...{ api, gameId, open, actions }} locked={busy || open.stuck !== undefined} />
              : view.kind === 'health' ? <Health {...{ api, gameId, open, actions }} locked={busy} onGet={get} onPlugins={() => setTab('plugins')} onLook={() => look.current()} />
              : <OwnMods {...{ open, nexus, canAdd, busy, actions }} view={ownView} onView={setOwnView} online={game?.modes?.some((mode) => mode === 'multiplayer' || mode === 'coop') === true} onAdd={pick} onRetry={() => look.current()} onConflicts={() => go({ kind: 'conflicts' })} />}
          </>}
      </div>
      {work && <div className="mod-work" role="status"><p>Changing files <span className="muted">{work.done} of {work.total}</span></p><progress max={work.total} value={work.done} /></div>}
      {asking?.kind === 'choose' && <Fomod {...{ api, pending, run }} picked={asking.picked} picks={asking.picks} onClose={drop} onDone={(picked, picks) => setAsking({ kind: 'add', picked, setup: asking.picked, picks })} />}
      {asking?.kind === 'update' && nexus?.updates[asking.mod.id] && <UpdateMod {...{ api, gameId, run }} mod={asking.mod} update={nexus.updates[asking.mod.id]!} premium={nexus.account === 'premium'} onClose={close} />}
      {asking?.kind === 'source' && <FindSource {...{ api, gameId, pending, run }} mod={asking.mod} onClose={close} />}
      {asking?.kind === 'add' && <AddMod onBack={asking.setup && (() => setAsking({ kind: 'choose', picked: asking.setup!, picks: asking.picks }))} api={api} gameId={gameId} title={title} picked={asking.picked} saves={saves && saves.game.places.some(({ on, files }) => on && files > 0) ? saves.standing : undefined} pending={pending} run={run} onClose={(isAdded) => { if (isAdded) close(); else drop() }} />}
      {asking?.kind === 'changed' && <ChangedFiles files={asking.files} onChoose={(how) => { close(); void change(asking.change, how) }} onClose={close} />}
      {asking?.kind === 'several' && open && (
        <SeveralDialog kind={asking.what} mods={asking.mods} open={open} nexus={nexus} onClose={close} onConfirm={(ids) => {
          close()
          if (asking.what === 'update') updateAll(asking.mods)
          else void change(asking.what === 'remove' ? { do: 'remove', ids } : { do: 'switch', ids, on: asking.what === 'on' })
        }} />
      )}
      {asking?.kind === 'category' && open && (
        <CategoryDialog mods={asking.mods} open={open} onClose={close} onSet={(name) => { close(); void change({ do: 'category', ids: asking.mods.map(({ id }) => id), ...(name && { name }) }) }}
          onNew={(name, colour) => { close(); void change({ do: 'editCategory', name, colour }).then((ok) => { if (ok) void change({ do: 'category', ids: asking.mods.map(({ id }) => id), name }) }) }} />
      )}
      {asking?.kind === 'categories' && open && <CategoriesDialog open={open} busy={busy} onClose={close} onEdit={(category) => void change({ do: 'editCategory', ...category })} onDelete={(id) => void change({ do: 'deleteCategory', id })} />}
      {asking?.kind === 'results' && <ResultsDialog results={asking.results} note={asking.note} onClose={close} />}
      {asking?.kind === 'compare' && <CompareDialog sets={sets} own={own} first={asking.first} onClose={close} />}
      {asking?.kind === 'import' && (
        <ImportDialog set={asking.set} canGet={canAdd && nexus !== undefined} onClose={close} onImport={(name, gets) => {
          close()
          void change({ do: 'importSet', token: asking.set.token, name }).then((ok) => { if (ok && gets) get(asking.set.mods.flatMap(({ name: mod, nexus: from, have }) => (from && !have ? [{ ...from, name: mod }] : []))) })
        }} />
      )}
      {asking?.kind === 'found' && (
        <Dialog danger={asking.how === 'delete'} title={asking.how === 'delete' ? `Delete ${asking.mod.name}?` : `Make ${asking.mod.name} one of your mods?`} confirm={asking.how === 'delete' ? 'Delete' : 'Take over'} onClose={close} onConfirm={() => { close(); void change({ do: 'found', id: asking.mod.id, how: asking.how }) }}>
          <p>{asking.how === 'delete' ? 'Its files go to the Recycle Bin. The app does not know if they replaced files of the game. If the game does not start afterwards, let its store check the files.' : 'The files in the game stay as they are. The app copies them to its own folder, so that you can turn the mod off, order it and give it a category. It does not know which files of the game the mod replaced before.'}</p>
        </Dialog>
      )}
      {asking?.kind === 'remove' && (
        <Dialog danger title={`Remove ${asking.mod.name}?`} confirm="Remove" onClose={close} onConfirm={() => { close(); void change({ do: 'remove', ids: [asking.mod.id] }) }}>
          <p>{asking.mod.on ? 'Its files leave the game, and the files that it replaced come back. ' : ''}The app’s own copy of the mod goes to the Recycle Bin.</p>
        </Dialog>
      )}
      {asking?.kind === 'forget' && (
        <Dialog danger title="Remove these mods from the app?" confirm="Remove" onClose={close} onConfirm={() => { close(); void change({ do: 'forget' }).then((ok) => { if (ok) onBack() }) }}>
          <p>The app’s copies of these mods, and all files that it kept for {title}, go to the Recycle Bin.</p>
        </Dialog>
      )}
      {asking?.kind === 'deleteSet' && <Dialog danger title={`Delete the set ${asking.set.name}?`} confirm="Delete" onClose={close} onConfirm={() => { close(); void change({ do: 'deleteSet', id: asking.set.id }) }}><p>Its mods stay, and nothing in the game changes.</p></Dialog>}
      {asking?.kind === 'set' && (
        <NameDialog title="Save as a set" confirm="Save" onClose={close} check={checkName} onSubmit={(name) => { close(); void change({ do: 'saveSet', name }) }}>
          <p>A set remembers which mods are on and in which order, so that you can switch between sets. A set with the same name is replaced.</p>
        </NameDialog>
      )}
      {asking?.kind === 'renameSet' && <NameDialog title={`Rename ${asking.set.name}`} confirm="Rename" initial={asking.set.name} onClose={close} check={checkName} onSubmit={(name) => { close(); void change({ do: 'renameSet', id: asking.set.id, name }) }} />}
      {asking?.kind === 'copySet' && <NameDialog title={`Duplicate ${asking.set.name}`} confirm="Duplicate" initial={`${asking.set.name} 2`} onClose={close} check={checkName} onSubmit={(name) => { close(); void change({ do: 'copySet', id: asking.set.id, name }) }} />}
    </main>
  )
}

function Sub({ title, onBack }: { title: string; onBack: () => void }) {
  const back = useBack(onBack)
  return <div className="nexus-bar mod-sub"><BackButton label="Your mods" buttonRef={back} onClick={onBack} /><h2>{title}</h2></div>
}
