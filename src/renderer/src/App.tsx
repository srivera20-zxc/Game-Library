import { useEffect, useMemo, useRef, useState } from 'react'
import { collectionMembers, createMatcher, isExcluded, isGamePass, reasons, rulesOf, sameName, startOfDay, type Automatic } from '../../shared/collections'
import { isExtra } from '../../shared/extras'
import { automationChoices, usualChoices, type Automation } from '../../shared/automations'
import type { Collection, Game, GameAction, LibraryApi, LibrarySnapshot, PickedGame, Result } from '../../shared/types'
import { CHANGELOG, newsKey, newsSince, type Release } from './changelog'
import { CloseGame } from './components/CloseGame'
import { CollectionEditor } from './components/CollectionEditor'
import { AddGame } from './components/AddGame'
import { Changelog } from './components/Changelog'
import { Controller } from './components/Controller'
import { UpdateDialog } from './components/Update'
import { ExcludedGames } from './components/ExcludedGames'
import { Deals, useCardActions } from './components/Deals'
import { Details } from './components/Details'
import { EditGame, type GamePart } from './components/EmulatorDialogs'
import { Emulators } from './components/Emulators'
import { Dialog, NameDialog } from './components/Dialog'
import { Games } from './components/Games'
import { Icon } from './components/Icon'
import { Menu, MenuList, type Anchor, type MenuItem } from './components/Popup'
import { OverlayEditor, type Leave } from './components/OverlayEditor'
import type { Help } from './components/OverlayStatus'
import { Prices, type PriceSubject } from './components/Prices'
import { RandomGame } from './components/RandomGame'
import { SelectionBar } from './components/SelectionBar'
import { Settings } from './components/Settings'
import { Sidebar, viewTitle } from './components/Sidebar'
import { Mods } from './components/Mods'
import { Storage } from './components/Storage'
import { Tabs, type Page } from './components/Tabs'
import { HdrCountdown, HdrIsOff } from './components/HdrCountdown'
import { FirstRun, Loading, Notices, State, Toasts, type Notice } from './components/States'
import { Toolbar } from './components/Toolbar'
import { dealMarket } from '../../shared/deals'
import { gamePassGames, goodWishes } from './deals'
import { playerOf } from './emulators'
import { SaveDialogs } from './components/SaveDialogs'
import { SavesInDetails } from './components/SaveParts'
import { Saves } from './components/Saves'
import type { SaveAsking } from './saves'
import { AutomationsInDetails, AfterCard, RunPanel } from './components/AutomationParts'
import { Automations } from './components/Automations'
import type { Use } from './automations'
import { gameCount, itemCount, STORES } from './format'
import { noticeOf } from './overlay-help'
import {
  checkCollectionName, compareNames, countChoices, countGames, countGenreChoices, filterGames, filtersFor, gamesInView, gamesWithHdr, hasGenre, isFiltering, keyOf, NO_FILTERS, NOTHING_SELECTED, planAutomation, planFlag, planHdr, planMembership, planMove, movesOf, planIsGame,
  RECENT_DAYS, rulesForView, sortGames, type Edit, type Filters, type Flag, type Selection, type Sort, type View,
  isGameOpen, notInCollection, planExceptions, startsSearch
} from './library'
import { loadPrefs, moveFilters, savePrefs, withFilters, type Prefs } from './prefs'
import { describeRule, describeRules, freeName, suggestName } from './rules'
import { parseTabs, placeOfKey, tabsToSave } from './tabs'
import { useLook } from './useLook'
import { useLibrary, useRequests, type ToastAction } from './useLibrary'

export function App({ api }: { api: LibraryApi }) {
  const [state, retry] = useLibrary(api)
  switch (state.phase) {
    case 'loading':
      return <Loading />
    case 'failed':
      return (
        <div className="state-full">
          <State alert title="Your library could not be opened" text={state.error}>
            <button type="button" className="button primary" onClick={retry}>Try again</button>
          </State>
        </div>
      )
    case 'ready':
      return <Library api={api} snapshot={state.snapshot} />
  }
}

type OpenDialog =
  /** `excluded`: games that the rules should skip. */
  | { kind: 'create'; automatic?: Automatic; excluded?: string[]; gamePass: boolean }
  | { kind: 'edit'; collection: Collection }
  | { kind: 'excluded'; collection: Collection }
  /** `ids`: games to put in the new collection. `from`: the one they leave. */
  | { kind: 'createWith'; ids: string[]; from?: Collection; gamePass: boolean }
  | { kind: 'saveView'; automatic: Automatic; excluded: string[]; gamePass: boolean }
  /** `why`: what keeps the games shown from being rules. */
  | { kind: 'saveCopy'; ids: string[]; why: string; gamePass: boolean }
  | { kind: 'rename'; collection: Collection }
  | { kind: 'delete'; collection: Collection }
  | { kind: 'uninstall'; game: Game }
  | { kind: 'close'; game: Game; forced?: boolean }
  | { kind: 'addGame'; picked: PickedGame }
  | { kind: 'changeAdded'; game: Game }
  | { kind: 'removeAdded'; game: Game }
  /** A game that an emulator plays. */
  | { kind: 'emulated'; id: string; part: GamePart }
  | { kind: 'changelog' }
  /** Once after an update. */
  | { kind: 'news'; releases: Release[] }
  | { kind: 'update' }
  | { kind: 'prices'; subject: PriceSubject }
  /** `games`: as they were when it opened, so that a sync does not change them during the spin. */
  | { kind: 'random'; games: Game[] }

interface GameMenu {
  game: Game
  anchor: Anchor
  step: 'actions' | 'collections' | 'move' | 'automations'
}

const STEAM_HINT = 'steam-hint'
const EXTRAS_HINT = 'extras-hint'
const OVERLAY_WARNING = 'overlay-warning'
const UNDO = 'Undo'
const NO_AUTOMATIONS: Automation[] = []
const CONTROLS = ['players', 'indie', 'vr', 'finished', 'hdr', 'playtime', 'length', 'store', 'install'] as const
/** Every filter set to something, to see which ones a view turns off. */
const ALL_SET: Filters = { ...NO_FILTERS, store: 'steam', install: 'installed', finished: 'finished', playtime: 'none', players: 'single', indie: 'indie', vr: 'vr', length: 'short', hdr: 'on' }
const FLAG_TEXT: Record<Flag, [on: string, off: string]> = {
  finished: ['marked as finished', 'marked as not finished'],
  favourite: ['added to favourites', 'removed from favourites'],
  hidden: ['hidden. Find hidden games under Hidden', 'put back in the library'],
  noFocus: ['left out of focus mode', 'set to use focus mode']
}

function useNow(): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

function Library({ api, snapshot }: { api: LibraryApi; snapshot: LibrarySnapshot }) {
  const { games, userData, statuses } = snapshot
  const { toasts, dismiss, pending, run } = useRequests()
  const [prefs, setPrefs] = useState(loadPrefs)
  const [search, setSearch] = useState('')
  /** The offer to turn HDR on again that the user closed. */
  const [hdrSeen, setHdrSeen] = useState<number>()
  const [openId, setOpenId] = useState<string>()
  const [selected, setSelected] = useState<Selection>()
  const [menu, setMenu] = useState<GameMenu>()
  /** Shown in place of the games. */
  const [page, setPage] = useState<Page>()
  /** The game whose mods show on the Mods page. */
  const [modsOf, setModsOf] = useState<string>()
  /** The game whose saves show on the Saves page. */
  const [savesOf, setSavesOf] = useState<string>()
  const [saveAsking, setSaveAsking] = useState<SaveAsking>()
  /** The game that the user cannot see the overlay in. */
  const [help, setHelp] = useState<Help>()
  const guard = useRef<Leave>(undefined)
  /** Every way out of a page goes through here. */
  const leave: Leave = (go) => (guard.current ? guard.current(go) : go())
  const [dialog, setDialog] = useState<OpenDialog | undefined>(() => {
    const releases = newsSince(prefs.seenNews, snapshot.version)
    return releases.length > 0 ? { kind: 'news', releases } : undefined
  })
  const cards = useCardActions(api, snapshot, run)
  const findInGamePass = useMemo(() => gamePassGames(snapshot), [snapshot.games, snapshot.settings])
  const [dismissed, setDismissed] = useState<string[]>([])
  const searchRef = useRef<HTMLInputElement>(null)
  const now = useNow()
  // A click in the browser brought the user here, so that is what they want to see.
  const fromBrowser = snapshot.nexus?.offer?.id ?? snapshot.nexus?.note
  useEffect(() => { if (fromBrowser) leave(() => setPage('mods')) }, [fromBrowser])
  const { theme } = useLook(snapshot.settings)
  // Views and rules count whole days, so they are worked out again at midnight, not every minute.
  const today = startOfDay(now)

  const patchPrefs = (patch: Partial<Prefs>) => setPrefs((old) => ({ ...old, ...patch }))
  useEffect(() => savePrefs(prefs), [prefs])
  const tabs = useMemo(() => parseTabs(prefs.tabs), [prefs.tabs])
  const readNews = () => patchPrefs({ seenNews: newsKey(CHANGELOG[0]!) })
  // A new copy has no news, only what comes after it.
  useEffect(() => { if (prefs.seenNews === undefined) readNews() }, [])
  const fold = (id: string, open: boolean) => setPrefs((old) => ({ ...old, folds: { ...old.folds, [id]: open } }))

  const collections = useMemo(() => [...snapshot.collections].sort((a, b) => compareNames(a.name, b.name)), [snapshot.collections])
  const names = useMemo(() => collections.map(({ name }) => name), [collections])
  const members = useMemo(() => collectionMembers(collections, games, userData, today), [collections, games, userData, today])
  /** The games whose collections turn HDR on. */
  const hdrDefaults = useMemo(() => new Set(collections.flatMap(({ name, hdr }) => (hdr ? [...members.get(name)!] : []))), [collections, members])
  const withHdr = useMemo(() => gamesWithHdr(games, collections, userData, today), [games, collections, userData, today])
  const automations = snapshot.automations?.list ?? NO_AUTOMATIONS
  const automationUses = useMemo(() => new Map(automations.map((one): [string, Use] => [one.id, { choices: automationChoices(one, games, collections, userData, today), usual: usualChoices(one, games, collections, userData, today) }])), [automations, games, collections, userData, today])
  const running = useMemo(() => new Set(snapshot.running), [snapshot.running])
  const usesHdr = (id: string) => withHdr.has(id)
  const counts = useMemo(() => countGames(games, userData, today), [games, userData, today])
  const byId = useMemo(() => new Map(games.map((game) => [game.id, game])), [games])

  // The saved view can name a collection that has since gone.
  const saved = prefs.view
  const collection = saved.kind === 'collection' ? collections.find(({ name }) => name === saved.name) : undefined
  /** Off for those without Game Pass. Its collections wait until it is on again. */
  const catalogue = snapshot.settings.gamePassCatalogue !== false
  const listed = useMemo(() => (catalogue ? collections : collections.filter(({ gamePass }) => !gamePass)), [catalogue, collections])
  const gone = saved.kind === 'collection' ? !collection || !listed.includes(collection) : saved.kind === 'gamepass' && !catalogue
  const view: View = gone ? { kind: 'library' } : saved
  const viewKey = keyOf(view)
  const savedFilters = prefs.filters[viewKey]
  const filters = useMemo((): Filters => ({ ...NO_FILTERS, ...savedFilters, search }), [savedFilters, search])
  const applied = useMemo(() => filtersFor(view, filters), [viewKey, filters])
  const filtered = isFiltering(applied)
  const sort = view.kind === 'recent' ? prefs.recentSort : prefs.sort
  const setSort = (next: Sort) => patchPrefs(view.kind === 'recent' ? { recentSort: next } : { sort: next })

  const setFilters = (patch: Partial<Filters>, where = view) => {
    if (patch.search !== undefined) setSearch(patch.search)
    setPrefs((old) => withFilters(old, keyOf(where), { ...NO_FILTERS, ...old.filters[keyOf(where)], ...patch }))
  }

  const viewed = useMemo(() => gamesInView(games, userData, view, members, today), [games, userData, viewKey, members, today])
  const shown = useMemo(() => sortGames(filterGames(viewed, userData, applied, today, withHdr), sort), [viewed, userData, applied, sort, today, withHdr])
  const installedShown = useMemo(() => shown.filter(({ installed }) => installed), [shown])
  const genres = useMemo(() => countGenreChoices(viewed, userData, applied, today, withHdr), [viewed, userData, applied, today, withHdr])
  const genresKnown = useMemo(() => games.some(hasGenre), [games])
  const choices = useMemo(() => countChoices(viewed, userData, applied, today, withHdr), [viewed, userData, applied, today, withHdr])
  const open = openId === undefined ? undefined : byId.get(openId)

  // Changes reach only the selected games that are on show.
  const selectedIds = useMemo(() => (selected ? shown.filter(({ id }) => selected.ids.has(id)).map(({ id }) => id) : []), [selected, shown])
  const selecting = selected !== undefined && (selected.ids.size === 0 || selectedIds.length > 0)

  /** `open`: the game whose details show. */
  const goTo = (next: View, open?: string) => leave(() => {
    setPage(undefined)
    setOpenId(open)
    setSelected(undefined)
    // Each view has its own filters, but a search is over.
    setSearch('')
    patchPrefs({ view: next })
  })
  const focusGames = () => document.querySelector<HTMLElement>('.canvas [data-active="true"]')?.focus()
  const openGame = (id: string) => {
    if (id === openId) document.querySelector<HTMLElement>('.details-main')?.focus()
    else setOpenId(id)
  }
  const select = (next: Selection) => {
    setSelected(next)
    setOpenId(undefined)
  }
  const selectAll = () => select({ ids: new Set(shown.map(({ id }) => id)) })
  const stopSelecting = () => {
    setSelected(undefined)
    requestAnimationFrame(focusGames)
  }

  const undoLast = () => {
    const toast = toasts.findLast(({ actions }) => actions?.some(({ label }) => label === UNDO))
    if (!toast) return false
    dismiss(toast.id)
    toast.actions?.find(({ label }) => label === UNDO)?.onSelect()
    return true
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || document.querySelector('dialog[open]')) return
    const typing = event.target instanceof Element && event.target.matches('input:not([type="checkbox"], [type="range"]), select, textarea')
    const settingsSearch = document.querySelector<HTMLInputElement>('.settings-search')
    const shortcut = event.ctrlKey || event.metaKey ? event.key.toLowerCase() : ''
    const place = placeOfKey(event)
    if (place !== undefined) {
      // The same tabs, in the same order, as for LB and RB.
      const tab = document.querySelectorAll<HTMLElement>('.tabs [data-view]')[place]
      if (!tab || document.querySelector('[role="menu"]')) return
      event.preventDefault()
      tab.focus()
      tab.click()
    } else if (shortcut === 'f') {
      event.preventDefault()
      if (settingsSearch) return settingsSearch.select()
      leave(() => {
        setPage(undefined)
        requestAnimationFrame(() => searchRef.current?.select())
      })
    } else if (shortcut === 'a' && !typing && !page) {
      event.preventDefault()
      if (shown.length > 0) selectAll()
    } else if (shortcut === 'z' && !typing) {
      if (undoLast()) event.preventDefault()
    } else if (!typing && startsSearch(event) && !document.querySelector('[role="menu"], [role="dialog"]')) {
      // Focused before Windows delivers the letter, which then lands in the box. That also keeps accents working.
      ;(settingsSearch ?? searchRef.current)?.select()
    } else if (event.key === 'Escape') {
      if (page) {
        // The same press would close the question that it opens.
        event.preventDefault()
        if (page === 'mods' && modsOf) setModsOf(undefined)
        else if (page === 'saves' && savesOf) setSavesOf(undefined)
        else if (page === 'automations') setPage('settings')
        else leave(() => setPage(undefined))
      } else if (selecting) stopSelecting()
      else if (openId) {
        setOpenId(undefined)
        requestAnimationFrame(focusGames)
      }
    }
  }
  const latestKeyDown = useRef(onKeyDown)
  latestKeyDown.current = onKeyDown
  useEffect(() => {
    const listener = (event: KeyboardEvent) => latestKeyDown.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  const nameGames = (ids: string[]) => (ids.length === 1 ? (byId.get(ids[0]!)?.title ?? 'The game') : gameCount(ids.length))
  /** One save for all games. `outcome` completes a sentence such as "Hades was …". */
  const apply = (edit: Edit, outcome: string, more: { note?: string; actions?: ToastAction[] } = {}) => {
    const { ids, steps } = edit
    const key = (which: 'change' | 'undo') => `games:${JSON.stringify(steps[0]?.[which])}:${ids[0]}`
    const save = async (which: 'change' | 'undo'): Promise<Result> => {
      for (const step of steps) {
        const result = await api.updateGames(step.ids, step[which])
        if (!result.ok) return result
      }
      return { ok: true }
    }
    const undo = () => void run(key('undo'), () => save('undo'), 'Undone.')
    const text = `${nameGames(ids)} ${ids.length === 1 ? 'was' : 'were'} ${outcome}.${more.note ? ` ${more.note}` : ''}`
    return run(key('change'), () => save('change'), { text, actions: [...(more.actions ?? []), { label: UNDO, onSelect: undo }] })
  }
  /** Favourites, finished games and games added by hand are never in Tools and extras, so a change to those can move something. */
  const moveNote = (edit: Edit): string | undefined => {
    const { toGames, toExtras } = movesOf(edit, byId, userData)
    const what = edit.ids.length === 1 ? 'It is' : toGames + toExtras === 1 ? 'One is' : `${toGames + toExtras} are`
    return toGames > 0 ? `${what} with your games again.` : toExtras > 0 ? `${what} in Tools and extras now.` : undefined
  }
  const setFlag = (ids: string[], flag: Flag, on: boolean) => {
    const edit = planFlag(userData, ids, flag, on)
    if (edit.ids.length > 0) void apply(edit, FLAG_TEXT[flag][on ? 0 : 1], { note: moveNote(edit) })
  }
  /** Whether a game can be left out of focus mode, or let in again. */
  const offersFocus = (ids: string[]) => ids.length > 0 && (snapshot.settings.focusMode === true || ids.some((id) => userData[id]?.noFocus))
  const setIsGame = (ids: string[], on: boolean) => {
    const edit = planIsGame(byId, userData, ids, on)
    if (edit.ids.length > 0) void apply(edit, on ? 'moved back to your games' : 'moved to Tools and extras')
  }
  const setHdr = (ids: string[], on: boolean) => {
    const edit = planHdr(userData, ids, hdrDefaults, on)
    if (edit.ids.length > 0) void apply(edit, on ? 'set to turn on HDR' : 'set to start without HDR')
  }
  const setAutomation = (ids: string[], { id, name }: Automation, on: boolean) => {
    const { usual } = automationUses.get(id)!
    const edit = planAutomation(userData, ids, id, (game) => usual.get(game)?.on === true, on)
    if (edit.ids.length > 0) void apply(edit, on ? `set to run “${name}”` : `set to start without “${name}”`)
  }
  const automationsPage = () => leave(() => { setOpenId(undefined); setSelected(undefined); setPage('automations') })
  const automationItems = (ids: string[]): MenuItem[] => [
    ...automations.map((one): MenuItem => {
      const on = ids.every((id) => automationUses.get(one.id)!.choices.get(id)?.on)
      return { label: `${on ? 'Turn off' : 'Turn on'} “${one.name}”${one.off ? ' (off for now)' : ''}`, icon: on ? 'check' : one.icon, onSelect: () => setAutomation(ids, one, !on) }
    }),
    { label: 'Manage automations', icon: 'settings', onSelect: automationsPage }
  ]
  /** A default for all games of a collection. A game can still go against it. */
  const setCollectionAutomation = (target: Collection, id: string, on: boolean) => {
    const { automations: old = [], ...rest } = target
    const next = on ? [...old, id] : old.filter((one) => one !== id)
    return updateCollection(target, { ...rest, ...(next.length > 0 && { automations: next }) })
  }
  /** Whether the rules of a collection match a game, leaving aside exclusions. `leaving`: once it is out of that collection, which can be all that makes it a game. */
  const matching = (target: Collection | undefined, leaving?: string) => {
    const automatic = target && rulesOf(target)
    const matcher = automatic && createMatcher(automatic, today)
    return (id: string) => {
      const data = userData[id]
      const after = leaving === undefined ? data : { ...data, collections: data?.collections?.filter((name) => !sameName(name, leaving)) }
      return matcher?.check(byId.get(id)!, after) === 'in'
    }
  }
  const addToCollection = (ids: string[], name: string) => {
    const edit = planMembership(userData, ids, name, true, matching(collections.find((other) => other.name === name)))
    if (edit.ids.length > 0) return apply(edit, `added to ${name}`, { note: moveNote(edit) })
    return run('already-there', async () => ({ ok: true }), `Already added to ${name}.`)
  }
  const removeFromCollection = (ids: string[], from: Collection) => {
    const { name } = from
    const byRules = matching(from)
    const edit = planMembership(userData, ids, name, false, byRules)
    if (edit.ids.length === 0) return
    void apply(edit, `removed from ${name}`, { note: moveNote(edit) ?? (edit.ids.some(byRules) ? `The rules will skip ${edit.ids.length === 1 ? 'it' : 'them'} from now on.` : undefined) })
  }
  const moveToCollection = (ids: string[], from: Collection, to: Collection) => {
    const byRules = matching(from)
    const edit = planMove(userData, ids, { name: from.name, byRules }, { name: to.name, byRules: matching(to, from.name) })
    if (edit.ids.length === 0) return
    void apply(edit, `moved from ${from.name} to ${to.name}`, edit.ids.some(byRules) ? { note: `The rules of ${from.name} will skip ${edit.ids.length === 1 ? 'it' : 'them'} from now on.` } : {})
  }
  /** New collections made here belong under the Game Pass catalogue. */
  const inGamePass = view.kind === 'gamepass' || collection?.gamePass === true
  const allGamePass = (ids: string[]) => ids.every((id) => isGamePass(byId.get(id)!))
  const offeredFor = (ids: string[]) => (allGamePass(ids) ? listed : collections.filter(({ gamePass }) => !gamePass))
  const moveItems = (ids: string[], from: Collection): MenuItem[] => [
    { label: 'New collection…', icon: 'plus', onSelect: () => setDialog({ kind: 'createWith', ids, from, gamePass: inGamePass && allGamePass(ids) }) },
    ...offeredFor(ids).filter((other) => other !== from).map((to): MenuItem => ({ label: to.name, icon: to.automatic ? 'automatic' : 'folder', onSelect: () => moveToCollection(ids, from, to) }))
  ]
  const excludedFrom = (name: string) => games.filter(({ id }) => isExcluded(name, userData[id])).map(({ id }) => id)
  const collectionItems = (ids: string[], offered: Collection[]): MenuItem[] => [
    { label: 'New collection…', icon: 'plus', onSelect: () => setDialog({ kind: 'createWith', ids, gamePass: inGamePass && allGamePass(ids) }) },
    ...offered.map(({ name, automatic }): MenuItem => ({ label: name, icon: automatic ? 'automatic' : 'folder', onSelect: () => void addToCollection(ids, name) }))
  ]

  /** A tool such as Wallpaper Engine shows its window when it is started again. */
  const isOpen = (game: Game) => running.has(game.id) && !isExtra(game, userData[game.id])
  const act = (game: Game, action: GameAction) => {
    if (action === 'play' && isOpen(game)) return setDialog({ kind: 'close', game })
    const { installs, uninstalls } = STORES[game.store]
    const messages: Partial<Record<GameAction, string>> = {
      play: `Starting ${game.title}.`,
      install: `Opening ${installs} to install ${game.title}.`,
      uninstall: `Opening ${uninstalls}.`
    }
    void run(`action:${game.id}`, () => api.runAction(game.id, action), messages[action])
  }
  /** Choosing the program and looking it up is one step for the user. */
  const addGame = () => void run('addGame', async () => {
    const result = await api.pickGame()
    if (result.ok && result.picked) setDialog({ kind: 'addGame', picked: result.picked })
    return result
  })
  const saveAdded = async (picked: PickedGame, title: string, appId?: string) => {
    const result = await api.addGame(picked.token, title, appId)
    if (!result.ok) return result.error
    closeDialog()
    goTo({ kind: 'library' }, result.id)
    void run('added', async () => ({ ok: true }), `${title} was added.`)
    return undefined
  }
  const saveChanged = async (game: Game, title: string, appId?: string) => {
    const result = await api.editAddedGame(game.id, title, appId)
    if (!result.ok) return result.error
    closeDialog()
    return undefined
  }
  const addedActions = (game: Game) => game.store !== 'other' ? undefined : {
    onLocate: () => void run(`action:${game.id}`, () => api.locateAddedGame(game.id)),
    onChange: () => setDialog({ kind: 'changeAdded', game }),
    onRemove: () => setDialog({ kind: 'removeAdded', game })
  }
  const playDisc = (game: Game, disc: number) => void run(`action:${game.id}`, () => api.playDisc(game.id, disc), `Starting ${game.title}, disc ${disc}.`)
  const showEmulators = () => leave(() => setPage('emulators'))
  const emulatedActions = (game: Game) => {
    const one = game.store === 'emulator' ? snapshot.emulators?.games.find(({ id }) => id === game.id) : undefined
    return one && {
      game: one,
      player: playerOf(snapshot.emulators!, one)?.name,
      onEdit: (part: GamePart) => setDialog({ kind: 'emulated', id: one.id, part }),
      onPage: showEmulators,
      onDisc: (disc: number) => playDisc(game, disc),
      onFile: () => void run('emulators:link', () => api.openEmulatorLink({ to: 'game', id: one.id })),
      onLeaveOut: () => void run('emulators:games', () => api.changeEmulators({ kind: 'games', ids: [one.id], leftOut: true }), {
        text: `${game.title} was left out. Find it in the Emulators tab, under Games.`,
        actions: [{ label: UNDO, onSelect: () => void run('emulators:games', () => api.changeEmulators({ kind: 'games', ids: [one.id], leftOut: false }), 'Undone.') }]
      })
    }
  }
  const syncAll = () => void run('sync', () => api.sync())

  const checkName = (input: string) => checkCollectionName(input, names)
  const closeDialog = () => setDialog(undefined)
  /** `ids`: games to add by hand. Gives whether they were. */
  const createCollection = async (next: Collection, ids: string[] = [], excluded: string[] = []) => {
    if (!(await run('collections', () => api.createCollection(next)))) return false
    closeDialog()
    const added = ids.length === 0 || (await run('collections', () => api.updateGames(ids, { addToCollections: [next.name] })))
    if (excluded.length > 0) await run('collections', () => api.updateGames(excluded, { excludeFrom: [next.name] }))
    goTo({ kind: 'collection', name: next.name })
    // The button that opened the dialog is often gone in the new view.
    requestAnimationFrame(focusGames)
    return added
  }
  /** `include`: games to stop excluding. */
  const updateCollection = async (from: Collection, next: Collection, keep: string[] = [], include: string[] = []) => {
    // First, so that no game is missing in between.
    if (keep.length > 0 && !(await run('collections', () => api.updateGames(keep, { addToCollections: [from.name] })))) return
    if (include.length > 0 && !(await run('collections', () => api.updateGames(include, { includeIn: [from.name] })))) return
    if (!(await run('collections', () => api.updateCollection(from.name, next)))) return
    closeDialog()
    const to: View = { kind: 'collection', name: next.name }
    setPrefs((old) => ({ ...moveFilters(old, keyOf({ kind: 'collection', name: from.name }), keyOf(to)), ...(old.view.kind === 'collection' && old.view.name === from.name && { view: to }) }))
  }
  const deleteCollection = async (name: string) => {
    if (await run('collections', () => api.deleteCollection(name))) setPrefs((old) => moveFilters(old, keyOf({ kind: 'collection', name })))
  }
  const saveView = () => {
    const automatic = rulesForView(view, collections, filters)
    // Being in Game Pass is a given there, so it needs no rule.
    const rules = automatic?.rules.filter(({ field }) => !inGamePass || field !== 'gamePass') ?? []
    if (automatic && rules.length > 0) return setDialog({ kind: 'saveView', gamePass: inGamePass, automatic: { ...automatic, rules }, excluded: collection ? excludedFrom(collection.name) : [] })
    const why = applied.hdr !== 'any' ? 'a collection can turn on HDR itself, so its rules cannot ask about it'
      : collection && !collection.automatic ? `${collection.name} is filled by hand`
      : collection?.automatic?.match === 'any' ? `${collection.name} matches any of several rules`
      : 'the filters need more rules than a collection can have'
    setDialog({ kind: 'saveCopy', gamePass: inGamePass, ids: shown.map(({ id }) => id), why })
  }

  const stores = new Set(games.map(({ store }) => store))
  const steam = statuses.find(({ store }) => store === 'steam')
  const syncNotices: Notice[] = statuses
    .filter((status) => (status.connection === 'expired' || status.lastError) && !snapshot.settings.hiddenStores?.includes(status.store))
    .map(({ store, lastError }) => ({
      key: `${store}:${lastError ?? 'expired'}`,
      problem: true,
      settings: true,
      text: `${STORES[store].name}: ${lastError ?? (store === 'steam' ? 'The saved key was not accepted.' : 'The sign-in has ended.')} Saved games are still shown.`
    }))
  const notices: Notice[] = [
    ...(snapshot.notices ?? []).map((text) => ({ key: `saved:${text}`, problem: true, settings: false, text })),
    ...syncNotices
  ]
  if (view.kind === 'library' && counts.library > 0 && steam?.connection === 'disconnected' && !snapshot.settings.hiddenStores?.includes('steam') && !prefs.steamHintDismissed) {
    notices.push({ key: STEAM_HINT, problem: false, settings: true, text: 'Steam shows only the games installed on this PC. Add a free Steam Web API key in Settings to see the rest.' })
  }

  /** Moved by the app. What the user called "not a game" is no news to them. */
  const moved = counts.extras === 0 ? 0 : games.filter((game) => isExtra(game, userData[game.id]) && userData[game.id]?.isGame === undefined && !userData[game.id]?.hidden).length
  if (view.kind === 'library' && moved > 0 && !prefs.extrasHintDismissed) {
    const showExtras = () => {
      goTo({ kind: 'extras' })
      patchPrefs({ extrasHintDismissed: true })
    }
    const text = `${itemCount(moved)} ${moved === 1 ? 'was' : 'were'} moved to Tools and extras, such as programs, test versions and bonus content.`
    notices.push({ key: EXTRAS_HINT, problem: false, settings: false, text, link: { label: moved === 1 ? 'Show it' : 'Show them', onSelect: showExtras } })
  }
  const { warning } = snapshot.overlay ?? {}
  const readWarning = () => warning && void run('overlayGame', () => api.answerOverlayGame(warning.program, 'told'))
  if (warning) {
    const showHelp = () => {
      setHelp(warning)
      setPage('overlay')
      readWarning()
    }
    notices.unshift({ key: OVERLAY_WARNING, problem: true, settings: false, text: noticeOf(warning), link: { label: 'See the fix', onSelect: showHelp } })
  }
  const syncing = statuses.some((status) => status.syncing)
  const connected = steam?.connection === 'connected'

  function emptyState() {
    if (filtered) {
      const search = applied.search.trim()
      const elsewhere = (['library', 'gamepass'] as const)
        .filter((kind) => kind !== view.kind)
        .map((kind) => ({ kind, count: search ? filterGames(gamesInView(games, userData, { kind }, members, today), userData, { ...NO_FILTERS, search }, today).length : 0 }))
        .filter(({ count }) => count > 0)
      return (
        <State title="No games match" text={search ? `Nothing in ${viewTitle(view)} matches “${search}” with these filters.` : 'No games fit these filters.'}>
          <button type="button" className="button" onClick={() => setFilters(NO_FILTERS)}>Clear search and filters</button>
          {elsewhere.map(({ kind, count }) => (
            <button key={kind} type="button" className="button" onClick={() => { goTo({ kind }); setFilters({ ...NO_FILTERS, search }, { kind }) }}>
              {`${viewTitle({ kind })} (${count})`}
            </button>
          ))}
        </State>
      )
    }
    if (view.kind === 'library' && !connected) return <FirstRun statuses={statuses} pending={pending} onSettings={() => setPage('settings')} onScan={syncAll} />
    if (syncing && view.kind !== 'collection') return <State title="Looking for games" text="Games appear here as each store finishes." />
    switch (view.kind) {
      case 'library':
        return <State title="No games found" text="Your stores returned no games, and none are installed on this PC."><button type="button" className="button" onClick={syncAll}>Sync now</button></State>
      case 'installed':
        return <State title="Nothing installed" text="Games you install through Steam, Epic or the Xbox app appear here." />
      case 'favourites':
        return <State title="No favourites yet" text="Select the star on a game to keep it here." />
      case 'recent':
        return <State title="Nothing played recently" text={`Games played in the last ${RECENT_DAYS} days appear here.`} />
      case 'finished':
        return <State title="No finished games yet" text="Right-click a game and choose Mark as finished. To mark many at once, use Select." />
      case 'gamepass':
        return <State title="The catalogue is empty" text="Sync to download it, or check the region in settings."><button type="button" className="button" onClick={syncAll}>Sync now</button></State>
      case 'hidden':
        return <State title="No hidden games" text="Games you hide are kept here, out of every other view." />
      case 'extras':
        return <State title="Nothing here" text="Programs, test versions and bonus content are kept here, out of every other view. To move something here, right-click it and choose Not a game." />
      case 'collection':
        return collection?.automatic ? (
          <State title="No games match right now" text="Games appear here by themselves when they match the rules above." />
        ) : (
          <State title="This collection is empty" text="Add rules and it fills itself, or right-click a game and choose Add to collection." />
        )
    }
  }

  function gameMenuItems({ game, anchor, step }: GameMenu): MenuItem[] {
    const many = selecting && selectedIds.includes(game.id) && selectedIds.length > 1
    const ids = many ? selectedIds : [game.id]
    if (step === 'collections') return collectionItems(ids, offeredFor(ids))
    if (step === 'move' && collection) return moveItems(ids, collection)
    const installed = ids.filter((id) => byId.get(id)?.installed)
    if (step === 'automations') return automationItems(installed)
    const allHdr = installed.every(usesHdr)
    const noFocus = installed.every((id) => userData[id]?.noFocus)
    const all = (flag: Flag) => ids.every((id) => userData[id]?.[flag] === true)
    const what = many ? `${gameCount(ids.length)} ` : ''
    const added = addedActions(game)
    const emulated = emulatedActions(game)
    const automate: MenuItem[] = automations.length > 0 && installed.length > 0 ? [{ label: many ? `Automations for ${gameCount(installed.length)}…` : 'Automations…', icon: 'automatic', onSelect: () => setMenu({ game, anchor, step: 'automations' }) }] : []
    const forOne: MenuItem[] = [
      game.installed
        ? { label: isOpen(game) ? 'Close game' : view.kind === 'extras' ? 'Open' : 'Play', icon: isOpen(game) ? 'close' : 'play', onSelect: () => act(game, 'play') }
        : emulated ? { label: 'Find its folder', icon: 'controller', onSelect: emulated.onPage } : added ? { label: 'Find the program', icon: 'search', onSelect: added.onLocate } : { label: 'Install', icon: 'installed', onSelect: () => act(game, 'install') },
      { label: 'Show details', icon: 'list', onSelect: () => { setSelected(undefined); setOpenId(game.id) } }
    ]
    const hide: MenuItem = { label: all('hidden') ? `Show ${what}in library` : `Hide ${what}`.trim(), icon: 'hidden', onSelect: () => setFlag(ids, 'hidden', !all('hidden')) }
    const selectOne: MenuItem = { label: 'Select', icon: 'check', onSelect: () => select({ ids: new Set([...(selected?.ids ?? []), game.id]) }) }
    if (view.kind === 'extras') {
      const back: MenuItem = { label: many ? `These ${itemCount(ids.length)} are games` : 'This is a game', icon: 'library', onSelect: () => setIsGame(ids, true) }
      return many ? [back, ...automate, hide] : [...forOne, back, ...automate, hide, selectOne]
    }
    const shared: MenuItem[] = [
      { label: `Mark ${what}as ${all('finished') ? 'not finished' : 'finished'}`, icon: 'flag', onSelect: () => setFlag(ids, 'finished', !all('finished')) },
      { label: all('favourite') ? `Remove ${what}from favourites` : `Add ${what}to favourites`, icon: 'star', onSelect: () => setFlag(ids, 'favourite', !all('favourite')) },
      ...(installed.length > 0
        ? [{ label: `Turn ${allHdr ? 'off' : 'on'} HDR${many ? ` for ${gameCount(installed.length)}` : ' for this game'}`, icon: 'screen' as const, onSelect: () => setHdr(installed, !allHdr) }]
        : []),
      ...(offersFocus(installed)
        ? [{ label: `${noFocus ? 'Use' : 'No'} focus mode for ${many ? gameCount(installed.length) : 'this game'}`, icon: 'hidden' as const, onSelect: () => setFlag(installed, 'noFocus', !noFocus) }]
        : []),
      ...automate,
      { label: `Add ${what}to collection…`, icon: 'plus', onSelect: () => setMenu({ game, anchor, step: 'collections' }) },
      ...(view.kind === 'hidden' ? [] : [{ label: many ? `Not games: move ${itemCount(ids.length)}` : 'Not a game', icon: 'extras' as const, onSelect: () => setIsGame(ids, false) }]),
      hide
    ]
    if (collection) shared.splice(-2, 0, { label: `Move ${what}to another collection…`, icon: 'move', onSelect: () => setMenu({ game, anchor, step: 'move' }) }, { label: `Remove ${what}from this collection`, icon: 'close', onSelect: () => removeFromCollection(ids, collection) })
    if (many) return shared
    return [...forOne, ...shared, ...(emulated ? [{ label: 'How it plays', icon: 'controller' as const, onSelect: () => emulated.onEdit('play') }, { label: 'Name and details', icon: 'settings' as const, onSelect: () => emulated.onEdit('details') }] : []), ...(added ? [{ label: 'Change name or cover', icon: 'settings' as const, onSelect: added.onChange }, { label: 'Remove from library', icon: 'close' as const, onSelect: added.onRemove }] : []), selectOne]
  }

  const editedGame = dialog?.kind === 'emulated' ? snapshot.emulators?.games.find(({ id }) => id === dialog.id) : undefined
  /** Whether the collection in the editor is one of Game Pass. */
  const editing = dialog?.kind === 'edit' ? dialog.collection.gamePass === true : dialog?.kind === 'create' && dialog.gamePass
  const selectedInstalled = selectedIds.filter((id) => byId.get(id)?.installed)
  const allSelected = (flag: Flag) => selectedIds.length > 0 && selectedIds.every((id) => userData[id]?.[flag] === true)

  return (
    <div className="app" data-page={page}>
      <Tabs
        page={page}
        order={tabs}
        onOrder={(order) => patchPrefs({ tabs: tabsToSave(order) })}
        onPage={(next) => leave(() => { setModsOf(undefined); setSavesOf(undefined); setPage(next) })}
        goodWishes={snapshot.wishlist ? goodWishes(snapshot.wishlist, dealMarket(snapshot.settings)) : 0}
        running={games.filter(isOpen)}
        onShow={(game) => goTo({ kind: 'library' }, game.id)}
        version={snapshot.version}
        onVersion={() => setDialog({ kind: 'changelog' })}
        update={snapshot.update}
        onUpdate={() => setDialog({ kind: 'update' })}
      />
      {!page && <Sidebar
        view={view}
        counts={counts}
        collections={listed}
        catalogue={catalogue}
        members={members}
        statuses={statuses}
        now={now}
        folds={prefs.folds}
        onFold={fold}
        onView={goTo}
        running={games.filter(isOpen)}
        onShow={(game) => setOpenId(game.id)}
        onClose={(game, forced) => setDialog({ kind: 'close', game, forced })}
        onSync={syncAll}
        onAdd={addGame}
        adding={pending.has('addGame')}
        hdr={snapshot.hdr}
        hdrBusy={pending.has('switch-hdr')}
        onHdr={(on) => void run('switch-hdr', () => api.switchHdr(on))}
        onDlssManager={snapshot.dlssManager ? () => void run('dlssManager', () => api.openDlssManager()) : undefined}
        onCreate={(gamePass) => setDialog({ kind: 'create', gamePass })}
        onEdit={(target) => setDialog({ kind: 'edit', collection: target })}
        onRename={(target) => setDialog({ kind: 'rename', collection: target })}
        onDelete={(target) => setDialog({ kind: 'delete', collection: target })}
      />}
      {page === 'overlay' ? (
        <OverlayEditor guard={guard} folds={prefs.folds} onFold={fold} api={api} snapshot={snapshot} run={run} help={help} onHelp={setHelp} />
      ) : page === 'deals' ? (
        <Deals api={api} snapshot={snapshot} now={now} pending={pending} run={run} actions={cards} filters={prefs.deals} onFilters={(deals) => patchPrefs({ deals })} onPrices={(subject) => setDialog({ kind: 'prices', subject })} />
      ) : page === 'mods' ? (
        <Mods api={api} snapshot={snapshot} gameId={modsOf} onGame={setModsOf} onShow={(game) => goTo({ kind: 'library' }, game.id)} now={now} pending={pending} run={run} />
      ) : page === 'emulators' ? (
        <Emulators api={api} snapshot={snapshot} now={now} pending={pending} run={run} onPlay={(game) => act(game, 'play')} onShow={(game) => goTo({ kind: 'library' }, game.id)} onFavourite={(game) => setFlag([game.id], 'favourite', !userData[game.id]?.favourite)} onEdit={(id, part) => setDialog({ kind: 'emulated', id, part })} />
      ) : page === 'saves' ? (
        <Saves api={api} snapshot={snapshot} gameId={savesOf} sorts={prefs.saveSorts} onSorts={(saveSorts) => patchPrefs({ saveSorts })} onGame={setSavesOf} onShow={(game) => goTo({ kind: 'library' }, game.id)} onAsk={setSaveAsking} now={now} pending={pending} run={run} />
      ) : page === 'storage' ? (
        <Storage api={api} snapshot={snapshot} now={now} pending={pending} run={run} isOpen={isOpen} onShow={(game) => goTo({ kind: 'library' }, game.id)} onUninstall={(game) => setDialog({ kind: 'uninstall', game })} />
      ) : page === 'automations' ? (
        <Automations api={api} snapshot={snapshot} collections={listed} uses={automationUses} now={now} pending={pending} run={run} onGames={(ids, automation, on) => setAutomation(ids, automation, on)} onCollection={(target, id, on) => void setCollectionAutomation(target, id, on)} onShow={(game) => goTo({ kind: 'library' }, game.id)} onBack={() => setPage('settings')} />
      ) : page === 'settings' ? (
        <Settings onAutomations={automationsPage} onOverlay={() => setPage('overlay')} onEmulators={showEmulators} folds={prefs.folds} onFold={fold} api={api} snapshot={snapshot} pending={pending} now={now} run={run} theme={theme} onUpdate={() => setDialog({ kind: 'update' })} onChangelog={() => setDialog({ kind: 'changelog' })} />
      ) : (
        <main className="main">
          <Toolbar
            title={viewTitle(view)}
            count={(view.kind === 'extras' ? itemCount : gameCount)(shown.length)}
            filters={applied}
            // filtersFor turns off the ones that this view already decides.
            controls={CONTROLS.filter((key) => filtersFor(view, ALL_SET)[key] !== 'any')}
            choices={choices}
            stores={stores}
            genres={genres}
            genresKnown={genresKnown}
            steamKey={steam?.connection !== 'disconnected'}
            sort={sort}
            layout={prefs.layout}
            coverSize={prefs.coverSize}
            onCoverSize={(coverSize) => patchPrefs({ coverSize })}
            selecting={selecting}
            onSaveView={filtered && view.kind !== 'hidden' && view.kind !== 'extras' ? saveView : undefined}
            searchRef={searchRef}
            onFilters={(patch) => setFilters(patch)}
            random={view.kind === 'extras' || view.kind === 'hidden' || inGamePass ? undefined : { count: installedShown.length, onOpen: () => setDialog({ kind: 'random', games: installedShown }) }}
            onSort={setSort}
            onLayout={(layout) => patchPrefs({ layout })}
            onSelecting={() => (selecting ? setSelected(undefined) : select(NOTHING_SELECTED))}
            onLeaveSearch={focusGames}
          />
          {view.kind === 'extras' && (
            <div className="view-rules">
              <Icon name="extras" />
              <span>Kept out of the other views and of collections, because of what their store calls them or because of their name.</span>
            </div>
          )}
          {collection && (
            <div className="view-rules">
              <Icon name={collection.automatic ? 'automatic' : 'folder'} />
              <span title={collection.automatic && describeRules(collection.automatic)}>{collection.automatic ? describeRules(collection.automatic) : 'Filled by hand'}</span>
              <button type="button" className="link" onClick={() => setDialog({ kind: 'edit', collection })}>{collection.automatic ? 'Edit rules' : 'Add rules'}</button>
              {collection.automatic && <button type="button" className="link" onClick={() => setDialog({ kind: 'excluded', collection })}>Excluded games</button>}
              {automations.length > 0 && (
                <Menu label="Automations for these games" className="link view-automations" items={automations.map((one): MenuItem => { const on = collection.automations?.includes(one.id) === true; return { label: `${on ? 'Turn off' : 'Turn on'} “${one.name}”`, icon: on ? 'check' : one.icon, onSelect: () => void setCollectionAutomation(collection, one.id, !on) } })}>
                  Automations{(collection.automations?.length ?? 0) > 0 && `: ${collection.automations!.length}`}
                </Menu>
              )}
              <label title="Play turns on HDR for the installed games in this collection. You can choose otherwise for a single game.">
                HDR for these games
                <input type="checkbox" role="switch" checked={collection.hdr === true} disabled={pending.has('collections')} onChange={(event) => void updateCollection(collection, { ...collection, hdr: event.target.checked })} />
              </label>
            </div>
          )}
          <Notices
            notices={notices.filter(({ key }) => !dismissed.includes(key))}
            onSettings={() => setPage('settings')}
            onDismiss={(key) => (key === STEAM_HINT ? patchPrefs({ steamHintDismissed: true }) : key === EXTRAS_HINT ? patchPrefs({ extrasHintDismissed: true }) : key === OVERLAY_WARNING ? readWarning() : setDismissed((all) => [...all, key]))}
          />
          <div className="content">
            {shown.length === 0 ? (
              emptyState()
            ) : (
              <Games
                label={viewTitle(view)}
                resetKey={JSON.stringify([viewKey, applied, sort, prefs.layout])}
                games={shown}
                userData={userData}
                withHdr={withHdr}
                running={running}
                onMiddleClick={collection && ((game) => removeFromCollection([game.id], collection))}
                layout={prefs.layout}
                coverSize={prefs.coverSize}
                effect={snapshot.settings.coverEffect ?? 'glow'}
                onCoverSize={(coverSize) => patchPrefs({ coverSize })}
                sort={sort}
                now={now}
                openId={open?.id}
                selection={selecting ? selected : undefined}
                onSelection={select}
                onMenu={(game, anchor) => setMenu({ game, anchor, step: 'actions' })}
                onSort={setSort}
                onOpen={openGame}
                onPlay={(game) => game.installed && act(game, 'play')}
                onFavourite={(game) => setFlag([game.id], 'favourite', !userData[game.id]?.favourite)}
              />
            )}
            {open && (
              <Details
                key={open.id}
                game={open}
                data={userData[open.id] ?? {}}
                running={running.has(open.id)}
                closes={isOpen(open)}
                focus={offersFocus([open.id])}
                status={statuses.find((status) => status.store === open.store)}
                memberships={collections
                  .filter(({ name }) => members.get(name)?.has(open.id))
                  .map((target) => ({ collection: target, because: target.automatic && !isExcluded(target.name, userData[open.id]) ? reasons(rulesOf(target)!, open, userData[open.id], today) : [] }))}
                addTo={collectionItems([open.id], offeredFor([open.id]).filter(({ name }) => !members.get(name)?.has(open.id)))}
                hdr={{
                  on: usesHdr(open.id),
                  from: collections.filter(({ name, hdr }) => hdr && members.get(name)?.has(open.id)).map(({ name }) => name),
                  own: userData[open.id]?.hdr !== undefined
                }}
                now={now}
                busy={pending.has(`action:${open.id}`)}
                onAction={(action) => act(open, action)}
                {...(snapshot.settings.animatedArt !== false && (isGameOpen(snapshot) ? { clipNote: 'Game running, animation paused' } : { findClip: api.findClip }))}
                added={addedActions(open)}
                emulated={emulatedActions(open)}
                onUninstall={() => setDialog({ kind: 'uninstall', game: open })}
                onPrices={open.access === 'gamepass' ? () => setDialog({ kind: 'prices', subject: { title: open.title } }) : undefined}
                onMods={open.installed && open.store !== 'emulator' ? () => { setModsOf(open.id); setPage('mods') } : undefined}
                automations={open.installed && snapshot.automations && <AutomationsInDetails state={snapshot.automations} choiceOf={(id) => { const { choices, usual } = automationUses.get(id)!; return { now: choices.get(open.id)!, usual: usual.get(open.id)! } }} onChange={(id, on) => setAutomation([open.id], automations.find((one) => one.id === id)!, on)} onPage={automationsPage} />}
                saves={<SavesInDetails key={open.id} api={api} state={snapshot.saves} gameId={open.id} title={open.title} now={now} run={run} busy={pending.has('saves') || snapshot.saves?.work !== undefined} onAsk={setSaveAsking} onPage={() => { setSavesOf(open.id); setPage('saves') }} />}
                onFlag={(flag, on) => setFlag([open.id], flag, on)}
                onHdr={(on) => setHdr([open.id], on)}
                onRemove={(target) => removeFromCollection([open.id], target)}
                onEdit={(target) => setDialog({ kind: 'edit', collection: target })}
                onClose={() => { setOpenId(undefined); requestAnimationFrame(focusGames) }}
              />
            )}
          </div>
          {selecting && (
            <SelectionBar
              count={selectedIds.length}
              total={shown.length}
              all={{ favourite: allSelected('favourite'), finished: allSelected('finished'), hidden: allSelected('hidden'), hdr: selectedInstalled.every(usesHdr) }}
              installed={selectedInstalled.length > 0}
              collections={collectionItems(selectedIds, offeredFor(selectedIds))}
              automations={automations.length > 0 && selectedInstalled.length > 0 ? automationItems(selectedInstalled) : undefined}
              onFlag={(flag, on) => (flag === 'hdr' ? setHdr(selectedInstalled, on) : setFlag(selectedIds, flag, on))}
              moveTo={collection && moveItems(selectedIds, collection)}
              onRemove={collection && (() => removeFromCollection(selectedIds, collection))}
              onSelectAll={selectAll}
              onClear={stopSelecting}
            />
          )}
        </main>
      )}

      {menu && (
        <MenuList
          key={menu.step}
          label={{ actions: `Actions for ${menu.game.title}`, collections: 'Add to collection', move: 'Move to collection', automations: 'Automations' }[menu.step]}
          items={gameMenuItems(menu)}
          anchor={menu.anchor}
          onClose={(refocus) => {
            setMenu(undefined)
            if (refocus) focusGames()
          }}
        />
      )}

      {(dialog?.kind === 'create' || dialog?.kind === 'edit') && (
        <CollectionEditor
          {...(dialog.kind === 'edit' ? { current: dialog.collection } : { automatic: dialog.automatic })}
          excluded={dialog.kind === 'edit' ? excludedFrom(dialog.collection.name) : (dialog.excluded ?? [])}
          gamePass={editing}
          games={editing ? games.filter(isGamePass) : games}
          userData={userData}
          names={names}
          now={today}
          checkName={(input) => checkCollectionName(input, names, dialog.kind === 'edit' ? dialog.collection.name : undefined)}
          checkHdr={() => api.checkHdr()}
          automations={automations}
          onSave={(next, keep, excluded) => void (dialog.kind === 'edit'
            ? updateCollection(dialog.collection, next, keep, excludedFrom(dialog.collection.name).filter((id) => !excluded.includes(id)))
            : createCollection(next, [], excluded))}
          onClose={closeDialog}
        />
      )}
      {editedGame && dialog?.kind === 'emulated' && (
        <EditGame api={api} state={snapshot.emulators!} game={editedGame} start={dialog.part}
          onSave={async (change) => {
            const result = await api.changeEmulators(change)
            if (result.ok) closeDialog()
            return result.ok ? undefined : result.error
          }}
          onChange={(change) => void run(`emulators:${change.kind}`, () => api.changeEmulators(change))}
          onLink={(link) => void run('emulators:link', () => api.openEmulatorLink(link))}
          onDisc={(disc) => { const game = byId.get(editedGame.id); if (game) { closeDialog(); playDisc(game, disc) } }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'news' && <Changelog version={snapshot.version} news={dialog.releases} onAll={() => { readNews(); setDialog({ kind: 'changelog' }) }} onClose={() => { readNews(); closeDialog() }} />}
      {dialog?.kind === 'changelog' && <Changelog version={snapshot.version} onClose={closeDialog} />}
      {dialog?.kind === 'update' && snapshot.update && <UpdateDialog update={snapshot.update} version={snapshot.version} playing={(snapshot.running?.length ?? 0) > 0} onUpdate={() => void run('installUpdate', () => api.installUpdate())} onClose={closeDialog} />}
      {dialog?.kind === 'prices' && (
        <Prices subject={dialog.subject} api={api} actions={cards} onClose={closeDialog} gamePass={{
          find: findInGamePass,
          has: snapshot.settings.hasGamePass === true,
          onHave: () => void run('hasGamePass', () => api.updateSettings({ hasGamePass: true })),
          onGet: (game) => { closeDialog(); act(game, game.installed ? 'play' : 'install') }
        }} />
      )}
      {dialog?.kind === 'random' && <RandomGame games={dialog.games} from={viewTitle(view)} now={now} onPlay={(game) => { closeDialog(); act(game, 'play') }} onClose={closeDialog} />}
      {dialog?.kind === 'excluded' && dialog.collection.automatic && (
        <ExcludedGames
          name={dialog.collection.name}
          automatic={dialog.collection.automatic}
          userData={userData}
          now={today}
          games={notInCollection(dialog.collection, members.get(dialog.collection.name) ?? new Set(), games, userData)}
          onSave={(choices) => {
            closeDialog()
            const edit = planExceptions(userData, dialog.collection.name, choices)
            const kinds = new Set(choices.values())
            const outcome = kinds.size > 1 ? 'changed in' : kinds.has('in') ? 'forced into' : 'left to the rules of'
            if (edit.ids.length > 0) void apply(edit, `${outcome} ${dialog.collection.name}`, { note: moveNote(edit) })
          }}
          onClose={closeDialog}
        />
      )}
      {dialog?.kind === 'createWith' && (
        <NameDialog title="New collection" confirm={dialog.from ? 'Create and move' : 'Create and add'} check={checkName} onClose={closeDialog}
          onSubmit={(name) => void createCollection({ name, ...(dialog.gamePass && { gamePass: true }) }, dialog.ids).then((made) => { if (made && dialog.from) removeFromCollection(dialog.ids, dialog.from) })}>
          <p>{nameGames(dialog.ids)} will be in it{dialog.from && `, and no longer in ${dialog.from.name}`}. You can add rules later so that it fills itself.</p>
        </NameDialog>
      )}
      {dialog?.kind === 'saveView' && (
        <NameDialog
          title="Save as collection"
          confirm="Save collection"
          initial={suggestName(dialog.automatic, names)}
          check={checkName}
          aside={<button type="button" className="link" onClick={() => setDialog({ kind: 'create', automatic: dialog.automatic, excluded: dialog.excluded, gamePass: dialog.gamePass })}>Edit rules first</button>}
          onClose={closeDialog}
          onSubmit={(name) => void createCollection({ name, automatic: dialog.automatic, ...(dialog.gamePass && { gamePass: true }) }, [], dialog.excluded)}
        >
          <p>It holds the games that match these rules, and updates by itself.</p>
          <ul className="rule-list">{dialog.automatic.rules.map((rule) => <li key={JSON.stringify(rule)}>{describeRule(rule)}</li>)}</ul>
        </NameDialog>
      )}
      {dialog?.kind === 'saveCopy' && (
        <NameDialog title="Save as collection" confirm="Save collection" initial={freeName(viewTitle(view), names)} check={checkName} onClose={closeDialog} onSubmit={(name) => void createCollection({ name, ...(dialog.gamePass && { gamePass: true }) }, dialog.ids)}>
          <p>This copies the {gameCount(dialog.ids.length)} shown now. It will not update by itself, because {dialog.why}.</p>
        </NameDialog>
      )}
      {dialog?.kind === 'rename' && (
        <NameDialog title="Rename collection" confirm="Rename" initial={dialog.collection.name} check={(input) => checkCollectionName(input, names, dialog.collection.name)} onClose={closeDialog}
          onSubmit={(name) => (name === dialog.collection.name ? closeDialog() : void updateCollection(dialog.collection, { ...dialog.collection, name }))} />
      )}
      {dialog?.kind === 'delete' && (
        <Dialog title={`Delete “${dialog.collection.name}”?`} confirm="Delete collection" danger onClose={closeDialog} onConfirm={() => { closeDialog(); void deleteCollection(dialog.collection.name) }}>
          <p>Only the collection is deleted. Its games stay in your library.</p>
        </Dialog>
      )}
      {dialog?.kind === 'addGame' && <AddGame key={dialog.picked.token} subject={{ picked: dialog.picked, already: dialog.picked.already && byId.get(dialog.picked.already)?.title }} onFind={api.findOnSteam} onSave={(title, appId) => saveAdded(dialog.picked, title, appId)} onClose={closeDialog} />}
      {dialog?.kind === 'changeAdded' && <AddGame subject={{ game: dialog.game }} onFind={api.findOnSteam} onSave={(title, appId) => saveChanged(dialog.game, title, appId)} onClose={closeDialog} />}
      {dialog?.kind === 'removeAdded' && (
        <Dialog title={`Remove ${dialog.game.title}?`} confirm="Remove from library" danger onClose={closeDialog} onConfirm={() => { closeDialog(); setOpenId(undefined); void run('removeAdded', () => api.removeAddedGame(dialog.game.id), `${dialog.game.title} was removed.`) }}>
          <p>The game stays on your PC. If you add the same program again, its hours, collections and other choices come back.</p>
        </Dialog>
      )}
      {dialog?.kind === 'close' && <CloseGame key={String(dialog.forced)} game={dialog.game} forced={dialog.forced} running={running.has(dialog.game.id)} api={api} onClose={closeDialog} />}
      {dialog?.kind === 'uninstall' && (
        <Dialog title={`Uninstall ${dialog.game.title}?`} confirm={`Open ${STORES[dialog.game.store].uninstalls.replace('the ', '')}`} onClose={closeDialog} onConfirm={() => { act(dialog.game, 'uninstall'); closeDialog() }}>
          <p>This opens {STORES[dialog.game.store].uninstalls}, where you finish the uninstall. Game Library does not delete game files itself.</p>
          {(snapshot.mods?.games[dialog.game.id]?.on ?? 0) > 0 && <p className="removals-warning"><Icon name="warning" /><span>Mods from Game Library are on. Turn them off first, in Mods, or some of their files may stay in the folder. The app keeps its own copies of the mods either way.</span></p>}
        </Dialog>
      )}
      {saveAsking && snapshot.saves && <SaveDialogs api={api} state={snapshot.saves} asking={saveAsking} run={run} onAsk={setSaveAsking} onClose={() => setSaveAsking(undefined)} />}
      <Toasts toasts={toasts} onDismiss={dismiss}>
        {snapshot.automations?.open.filter(({ asks }) => asks).slice(0, 2).map((game) => <AfterCard key={game.id} game={game} api={api} busy={pending.has('automations')} run={run} />)}
        {snapshot.automations?.run && <RunPanel now={snapshot.automations.run} api={api} busy={pending.has('automation-answer')} run={run} />}
        {snapshot.hdr?.offAt !== undefined && <HdrCountdown at={snapshot.hdr.offAt} api={api} busy={pending.has('hdr-countdown')} run={run} />}
        {snapshot.hdr?.offSince !== undefined && snapshot.hdr.offSince !== hdrSeen && <HdrIsOff api={api} busy={pending.has('hdr-back')} run={run} onDismiss={() => setHdrSeen(snapshot.hdr?.offSince)} />}
      </Toasts>
      {snapshot.gamepad && snapshot.settings.controller !== false && <Controller />}
    </div>
  )
}
