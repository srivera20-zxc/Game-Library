import { useEffect, useMemo, useRef, useState } from 'react'
import { isCatalogueOnly, isInByHand, LIMITS, parseRule, rulesOf, type Automatic, type RuleField } from '../../../shared/collections'
import { isSetAside } from '../../../shared/extras'
import type { Automation } from '../../../shared/automations'
import type { Collection, CollectionRule, Game, Result, StoreId } from '../../../shared/types'
import { gameCount, STORE_IDS, STORES } from '../format'
import { countGenres, hasGenre, type GenreCount, type NameCheck, type UserData } from '../library'
import { amountOf, conditionOf, describeRule, freeName, narrowings, previewRules, RULE_FIELDS, sameRule, startingPoints, suggestName, withAmount, withCondition, withUnknown, type AmountRule, type StartingPoint } from '../rules'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { GenrePicker } from './GenrePicker'
import { Icon } from './Icon'
import { Menu, Popover } from './Popup'

interface Draft {
  key: number
  rule: CollectionRule
}

interface Props {
  /** The collection being changed. Without it, this makes a new one. */
  current?: Collection
  /** Rules to begin with, when they come from somewhere else. */
  automatic?: Automatic
  /** Ids of games that the rules skip. */
  excluded: string[]
  /** It takes games from the Game Pass catalogue only. Then `games` has no others. */
  gamePass: boolean
  games: Game[]
  userData: UserData
  names: string[]
  now: number
  checkName: (input: string) => NameCheck
  /** Whether the main monitor supports HDR. */
  checkHdr: () => Promise<Result>
  /** `keep`: games to add by hand, so that they stay when the rules go. */
  automations: Pick<Automation, 'id' | 'name' | 'off'>[]
  onSave: (collection: Collection, keep: string[], excluded: string[]) => void
  onClose: () => void
}

const FIELDS = Object.entries(RULE_FIELDS) as [RuleField, (typeof RULE_FIELDS)[RuleField]][]
/** Every game there has the same answer to the other two. */
const GAME_PASS_FIELDS = FIELDS.filter(([field]) => field !== 'store' && field !== 'gamePass')

export function CollectionEditor({ current, automatic: given, excluded: before, gamePass, games, userData, names, now, checkName, checkHdr, automations, onSave, onClose }: Props) {
  const first = given ?? current?.automatic
  const nextKey = useRef(0)
  const draft = (rule: CollectionRule): Draft => ({ key: nextKey.current++, rule })
  const [byRules, setByRules] = useState(true)
  const [match, setMatch] = useState<Automatic['match']>(first?.match ?? 'all')
  const [drafts, setDrafts] = useState(() => (first?.rules ?? []).map(draft))
  const [name, setName] = useState(current?.name ?? '')
  // Until the user types a name, it follows the rules.
  const [ownName, setOwnName] = useState(current !== undefined)
  const [picked, setPicked] = useState<StartingPoint>()
  const [keepGames, setKeepGames] = useState(true)
  const [excluded, setExcluded] = useState(before)
  const [hdr, setHdr] = useState(current?.hdr === true)
  const [chosen, setChosen] = useState<readonly string[]>(current?.automations ?? [])
  const [hdrError, setHdrError] = useState('')
  const [error, setError] = useState('')
  const [added, setAdded] = useState<number>()

  const complete = drafts.flatMap(({ rule }) => parseRule(rule) ?? [])
  const automatic: Automatic = { match, rules: complete }
  // Rules added to a starting point go into its name, such as "Single-player backlog, indie".
  const more = picked ? complete.filter((rule) => !picked.automatic.rules.some((other) => sameRule(rule, other))) : []
  const shownName = ownName ? name : picked && more.length === 0 ? freeName(picked.name, names)
    : picked ? suggestName({ match, rules: more }, names, picked.name)
    : complete.length > 0 ? suggestName(automatic, names) : ''
  const starts = useMemo(() => (current ? undefined : startingPoints(games, userData, now, gamePass)), [current, gamePass, games, userData, now])

  const rulesKey = JSON.stringify(automatic)
  const genresKnown = useMemo(() => games.some(hasGenre), [games])
  const leftOut = useMemo(() => games.filter(({ id }) => excluded.includes(id)), [games, excluded])
  const offered = useMemo(() => (leftOut.length > 0 ? games.filter((game) => !leftOut.includes(game)) : games), [games, leftOut])
  const preview = useMemo(() => previewRules({ ...automatic, gamePass }, offered, userData, now), [rulesKey, offered, userData, now])
  const narrow = useMemo(
    () => (starts && match === 'all' && complete.length > 0
      ? narrowings(complete, games, userData, now, gamePass).filter(({ rule }) => !picked?.automatic.rules.some((other) => sameRule(rule, other)))
      : []),
    [starts, picked, rulesKey, games, userData, now]
  )
  const byHand = useMemo(
    () => (current ? games.filter((game) => isInByHand(current.name, userData[game.id]) && !isSetAside(game, userData[game.id])) : []),
    [current, games, userData]
  )
  const inRules = useMemo(() => new Set(preview.games), [preview])
  const extra = byHand.filter((game) => !inRules.has(game))
  const shown = [...extra, ...preview.games]
  const leaving = useMemo(
    () => (current?.automatic ? previewRules(rulesOf(current)!, games, userData, now).games.filter((game) => !before.includes(game.id) && !isInByHand(current.name, userData[game.id])) : []),
    [current, before, games, userData, now]
  )

  const pickedNames = picked ? [picked.name] : []
  const change = (next: Draft[]) => {
    setDrafts(next)
    if (next.length === 0) setPicked(undefined)
    setError('')
  }
  const setRule = (key: number, rule: CollectionRule) => change(drafts.map((other) => (other.key === key ? { key, rule } : other)))
  const addRule = (rule: CollectionRule) => {
    const next = draft(rule)
    change([...drafts, next])
    setAdded(next.key)
  }
  const start = (point: StartingPoint) => {
    setMatch(point.automatic.match)
    change(point.automatic.rules.map(draft))
    setPicked(point)
  }
  const toggleRule = (rule: CollectionRule) => {
    const others = drafts.filter((other) => !sameRule(other.rule, rule))
    change(others.length < drafts.length ? others : [...drafts, draft(rule)])
  }

  const includeUnknown = (field: RuleField) => change(drafts.map(({ key, rule }) => ({ key, rule: rule.field === field ? withUnknown(rule, true) : rule })))

  /** Counts for one genre rule: the games that the other rules would leave. */
  const genresFor = (key: number): GenreCount[] => {
    const others = match === 'all' ? drafts.filter((other) => other.key !== key).flatMap(({ rule }) => parseRule(rule) ?? []) : []
    const candidates = others.length > 0
      ? previewRules({ match, rules: others, gamePass }, games, userData, now).games
      : games.filter((game) => (gamePass || !isCatalogueOnly(game)) && !isSetAside(game, userData[game.id]))
    return countGenres(candidates)
  }

  const includeCatalogue = () => {
    const store = drafts.find(({ rule }) => rule.field === 'store')
    if (store?.rule.field === 'store') setRule(store.key, { ...store.rule, anyOf: [...store.rule.anyOf, 'xbox'] })
    else change([...drafts, draft({ field: 'store', anyOf: STORE_IDS })])
  }

  const chooseHdr = async (on: boolean) => {
    setHdr(on)
    setHdrError('')
    if (!on) return
    const result = await checkHdr()
    if (result.ok) return
    setHdr(false)
    setHdrError(result.error)
  }

  const submit = () => {
    const checked = checkName(shownName)
    if (!checked.ok) return setError(checked.error)
    const options = { ...(hdr && { hdr }), ...(chosen.length > 0 && { automations: [...chosen] }), ...(gamePass && { gamePass }) }
    if (!byRules) return onSave({ name: checked.name, ...options }, keepGames ? leaving.map(({ id }) => id) : [], excluded)
    const open = drafts.find(({ rule }) => !parseRule(rule))
    if (open) return setError(`Finish the ${RULE_FIELDS[open.rule.field].label.toLowerCase()} rule, or remove it.`)
    if (complete.length === 0) return setError('Add at least one rule, or choose By hand.')
    onSave({ name: checked.name, automatic, ...options }, [], excluded)
  }

  return (
    <Dialog wide title={current ? `Edit “${current.name}”` : gamePass ? 'New Game Pass collection' : 'New collection'} confirm={current ? 'Save' : 'Create collection'} error={error} onConfirm={submit} onClose={onClose}
      aside={byRules && <p className="editor-count" role="status"><strong>{gameCount(shown.length)}</strong> right now</p>}>
      {starts && (
        <section className="starts" aria-label="Starting points">
          <Starts title="Start with" points={starts.ready} picked={pickedNames} onPick={(point) => { setByRules(true); if (point.name === picked?.name) change([]); else start(point) }} />
          {byRules && narrow.length > 0 ? (
            <Starts title="And also" points={narrow.map(({ rule, count }) => ({ name: nameNarrowing(rule), rule, count }))} picked={narrow.filter(({ isOn }) => isOn).map(({ rule }) => nameNarrowing(rule))} onPick={({ rule }) => toggleRule(rule)} />
          ) : (
            starts.genres.length > 0 && <Starts title="By genre" points={starts.genres} picked={pickedNames} onPick={(point) => { setByRules(true); start(point) }} />
          )}
        </section>
      )}
      <div className="editor-top">
        <label className="field">
          Name
          <input autoFocus={!starts} value={shownName} placeholder="Collection name" onChange={(event) => { setName(event.target.value); setOwnName(event.target.value !== ''); setError('') }} />
        </label>
        <fieldset className="fill">
          <legend>Games are added</legend>
          <label className="check"><input type="radio" name="fill" checked={byRules} onChange={() => { setByRules(true); setError('') }} /><span>By rules</span></label>
          <label className="check"><input type="radio" name="fill" checked={!byRules} onChange={() => { setByRules(false); setError('') }} /><span>By hand</span></label>
        </fieldset>
      </div>

      {byRules ? (
        <>
          <div className="rules">
            <div className="rule-match">
              {drafts.length > 1 ? (
                <>
                  Match
                  <select aria-label="How many rules must match" value={match} onChange={(event) => setMatch(event.target.value as Automatic['match'])}>
                    <option value="all">all</option>
                    <option value="any">any</option>
                  </select>
                  of these rules
                </>
              ) : (
                'Games that match'
              )}
            </div>
            <ul>
              {drafts.map(({ key, rule }) => (
                <RuleRow key={key} fields={gamePass ? GAME_PASS_FIELDS : FIELDS} isNew={key === added} rule={rule} genres={rule.field === 'genre' ? genresFor(key) : []} genresKnown={genresKnown} invalid={error !== '' && !parseRule(rule)} onChange={(next) => setRule(key, next)} onRemove={() => change(drafts.filter((other) => other.key !== key))} />
              ))}
            </ul>
            {drafts.length < LIMITS.rules && (
              <Menu label="Add rule" className="button compact" items={(gamePass ? GAME_PASS_FIELDS : FIELDS).map(([, { label, start }]) => ({ label, onSelect: () => addRule(start) }))}>
                <Icon name="plus" />Add rule
              </Menu>
            )}
          </div>
          <section className="preview" aria-label="Preview">
            <p>
              {complete.length === 0 ? (starts ? 'Pick a starting point or add a rule.' : 'Add a rule to fill it.') : gamePass ? 'It updates by itself as the catalogue changes.' : 'It updates by itself as your games change.'}
              {extra.length > 0 && ` ${gameCount(extra.length)} added by hand ${extra.length === 1 ? 'stays' : 'stay'} too.`}
            </p>
            {shown.length > 0 && (
              <div className="preview-covers" role="img" aria-label={`Includes ${shown.slice(0, 5).map(({ title }) => title).join(', ')}`}>
                {shown.slice(0, 9).map((game) => <span key={game.id} title={game.title}><Cover game={game} /></span>)}
              </div>
            )}
            {preview.unknown.map(({ field, count }) => (
              <p key={field} className="preview-note"><Icon name="warning" /><span>{gameCount(count)} left out because the {UNKNOWN_NAMES[field]} is not known. <button type="button" className="link" onClick={() => includeUnknown(field)}>Include {count === 1 ? 'it' : 'them'}</button></span></p>
            ))}
            {preview.catalogue > 0 && (
              <p className="preview-note">
                <Icon name="catalogue" />
                <span>
                  {gameCount(preview.catalogue)} in the Game Pass catalogue also {preview.catalogue === 1 ? 'matches' : 'match'}, but {preview.catalogue === 1 ? 'is' : 'are'} not on this PC.{' '}
                  {match === 'all' && <button type="button" className="link" onClick={includeCatalogue}>Include {preview.catalogue === 1 ? 'it' : 'them'}</button>}
                </span>
              </p>
            )}
          </section>
          {leftOut.length > 0 && (
            <section className="excluded" aria-labelledby="excluded-title">
              <h3 id="excluded-title">Excluded games</h3>
              <p className="muted">The rules skip these. Select one to let it back in.</p>
              <div className="start-list">
                {leftOut.map(({ id, title }) => (
                  <button key={id} type="button" className="chip" aria-label={`Stop excluding ${title}`} title={`Stop excluding ${title}`} onClick={() => setExcluded(excluded.filter((other) => other !== id))}>
                    <span>{title}</span>
                    <Icon name="close" />
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      ) : (
        <section className="preview">
          <p className="muted">You choose the games. Right-click a game, or select several and use Add to collection.</p>
          {leaving.length > 0 && (
            <label className="check"><input type="checkbox" checked={keepGames} onChange={(event) => setKeepGames(event.target.checked)} /><span>Keep the {gameCount(leaving.length)} that the rules added</span></label>
          )}
        </section>
      )}
      <section className="switch-row editor-options">
        <div>
          <label htmlFor="collection-hdr">Turn on HDR for these games</label>
          <p id="collection-hdr-help">For installed games, when you press Play. You can still choose otherwise for a single game.</p>
          {hdrError && <p className="card-error" role="alert">{hdrError}</p>}
        </div>
        <input type="checkbox" role="switch" id="collection-hdr" aria-describedby="collection-hdr-help" checked={hdr} onChange={(event) => void chooseHdr(event.target.checked)} />
      </section>
      {automations.length > 0 && (
        <section className="editor-options" aria-labelledby="collection-automations">
          <h3 id="collection-automations">Automations for these games</h3>
          <div className="auto-checks">
            {automations.map(({ id, name, off }) => (
              <label key={id} className="check">
                <input type="checkbox" checked={chosen.includes(id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, id] : chosen.filter((one) => one !== id))} />
                <span title={name}>{name}{off && ' (off)'}</span>
              </label>
            ))}
          </div>
        </section>
      )}
    </Dialog>
  )
}

const UNKNOWN_NAMES: Record<RuleField, string> = {
  players: 'player mode', indie: 'indie status', vr: 'VR support', length: 'length', playtime: 'playtime', genre: 'genre', lastPlayed: 'last played date', size: 'size', added: 'date it was added',
  installed: '', finished: '', favourite: '', gamePass: '', store: '', title: ''
}

const nameNarrowing = (rule: CollectionRule): string => (rule.field === 'genre' ? rule.anyOf.join(', ') : describeRule(rule))

function Starts<T extends { name: string; count: number }>({ title, points, picked, onPick }: { title: string; points: T[]; picked: string[]; onPick: (point: T) => void }) {
  return (
    <div className="start-group" role="group" aria-label={title}>
      <h3>{title}</h3>
      <div className="start-list">
        {points.map((point) => (
          <button key={point.name} type="button" className="chip" aria-pressed={picked.includes(point.name)} onClick={() => onPick(point)}>
            <span>{point.name}</span>
            <span className="nav-count" aria-label={`${point.count} games`}>{point.count.toLocaleString('en')}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

interface RowProps {
  fields: typeof FIELDS
  /** Added just now, so the user continues with its value. */
  isNew: boolean
  rule: CollectionRule
  genres: GenreCount[]
  /** Whether any game in the library has a genre. */
  genresKnown: boolean
  invalid: boolean
  onChange: (rule: CollectionRule) => void
  onRemove: () => void
}

function RuleRow({ fields, isNew, rule, genres, genresKnown, invalid, onChange, onRemove }: RowProps) {
  const { label, conditions } = RULE_FIELDS[rule.field]
  const row = useRef<HTMLLIElement>(null)
  const waiting = useRef(isNew)
  useEffect(() => {
    if (!waiting.current) return
    waiting.current = false
    const control = row.current!.querySelector<HTMLElement>('.rule-value :is(input, button)') ?? row.current!.querySelectorAll('select')[1]
    control?.focus()
    // A genre rule is empty until something is ticked, so its list opens at once.
    if (control instanceof HTMLButtonElement) control.click()
  }, [])
  return (
    <li ref={row} className="rule" data-invalid={invalid || undefined}>
      <select aria-label="Rule" value={rule.field} onChange={(event) => onChange(RULE_FIELDS[event.target.value as RuleField].start)}>
        {fields.map(([field, info]) => <option key={field} value={field}>{info.label}</option>)}
      </select>
      {conditions.length > 1 ? (
        <select aria-label={`${label} condition`} value={conditionOf(rule)} onChange={(event) => onChange(withCondition(rule, event.target.value))}>
          {conditions.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      ) : (
        <span className="rule-word">{conditions[0]![1]}</span>
      )}
      <span className="rule-value"><RuleValue key={rule.field} rule={rule} genres={genres} genresKnown={genresKnown} onChange={onChange} /></span>
      {rule.orUnknown && (
        <button type="button" className="chip or-unknown" aria-label={`Leave out games whose ${UNKNOWN_NAMES[rule.field]} is not known`} title="Leave these out again" onClick={() => onChange(withUnknown(rule, false))}>
          <span>or not known</span><Icon name="close" />
        </button>
      )}
      <button type="button" className="icon-button" aria-label={`Remove ${label} rule`} title="Remove" onClick={onRemove}><Icon name="close" /></button>
    </li>
  )
}

function RuleValue({ rule, genres, genresKnown, onChange }: Pick<RowProps, 'rule' | 'genres' | 'genresKnown' | 'onChange'>) {
  switch (rule.field) {
    case 'genre':
      return (
        <Popover label="Genres" className="button value-button" content={<GenrePicker autoFocus options={genres} known={genresKnown} selected={rule.anyOf} onChange={(anyOf) => onChange({ ...rule, anyOf })} />}>
          <span>{rule.anyOf.join(', ') || 'Choose genres'}</span>
          <Icon name="arrow" />
        </Popover>
      )
    case 'store': {
      const toggle = (store: StoreId, on: boolean) => onChange({ ...rule, anyOf: STORE_IDS.filter((id) => (id === store ? on : rule.anyOf.includes(id))) })
      return STORE_IDS.map((store) => (
        <label key={store} className="check"><input type="checkbox" checked={rule.anyOf.includes(store)} onChange={(event) => toggle(store, event.target.checked)} /><span>{STORES[store].name}</span></label>
      ))
    }
    case 'title':
      return <input type="text" aria-label="Text in the title" maxLength={LIMITS.title} value={rule.contains} onChange={(event) => onChange({ field: 'title', contains: event.target.value })} />
    case 'playtime':
    case 'size':
    case 'lastPlayed':
    case 'added':
      return <Amount rule={rule} onChange={onChange} />
    default:
      return null
  }
}

function Amount({ rule, onChange }: { rule: AmountRule; onChange: (rule: CollectionRule) => void }) {
  const info = RULE_FIELDS[rule.field]
  const units = info.input?.kind === 'amount' ? info.input.units : []
  const amount = amountOf(rule)
  // The largest unit that gives a whole number, so 90 days reads as 3 months.
  const [size, setSize] = useState(() => units.findLast(([, unit]) => amount > 0 && amount % unit === 0)?.[1] ?? units[0]![1])
  const [text, setText] = useState(() => String(Math.round((amount / size) * 100) / 100))
  const update = (nextText: string, nextSize: number) => {
    setText(nextText)
    setSize(nextSize)
    onChange(withAmount(rule, nextText.trim() === '' ? NaN : Number(nextText) * nextSize))
  }
  return (
    <>
      <input type="number" min="0" step="any" aria-label={`${info.label} amount`} value={text} onChange={(event) => update(event.target.value, size)} />
      {units.length > 1 ? (
        <select aria-label="Unit" value={size} onChange={(event) => update(text, Number(event.target.value))}>
          {units.map(([label, unit]) => <option key={label} value={unit}>{label}</option>)}
        </select>
      ) : (
        <span className="rule-word">{units[0]![0]}</span>
      )}
    </>
  )
}
