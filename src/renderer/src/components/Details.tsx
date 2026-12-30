import type { Collection, CollectionRule, Game, GameAction, StoreStatus, UserGameData } from '../../../shared/types'
import { capitalise, formatDate, formatLastPlayed, formatLength, formatModes, formatPlaytime, formatReleased, formatSize, storeLabel, STORES, VR_DETAILS } from '../format'
import { isGenre, type Flag } from '../library'
import { describeRule } from '../rules'
import { Hero } from './Cover'
import { Installed } from './Games'
import { Icon } from './Icon'
import { Menu, type MenuItem } from './Popup'

interface Props {
  game: Game
  data: UserGameData
  status: StoreStatus | undefined
  /** The collections this game is in, with the rules that put it there. None means it was added by hand. */
  memberships: { collection: Collection; because: CollectionRule[] }[]
  /** For adding it to one it is not in. */
  addTo: MenuItem[]
  /** `from`: the collections that turn it on. `own`: this game goes against them. */
  hdr: { on: boolean; from: string[]; own: boolean }
  /** Focus mode is in use, so this game can be left out of it. */
  focus: boolean
  running: boolean
  /** The main button closes it. False for a tool, which Play brings to the front. */
  closes: boolean
  /** Only when the user wants moving pictures. */
  findClip?: (gameId: string) => Promise<string | undefined>
  /** Why no clip plays, when the user wants them. */
  clipNote?: string
  now: number
  busy: boolean
  onAction: (action: GameAction) => void
  onUninstall: () => void
  /** Only for a game that the user can play with Game Pass and does not have. */
  onPrices?: () => void
  /** Only for an installed game. */
  onMods?: () => void
  /** Only for a game that the user added. */
  added?: { onLocate: () => void; onChange: () => void; onRemove: () => void }
  onFlag: (flag: Flag, on: boolean) => void
  onHdr: (on: boolean) => void
  onRemove: (collection: Collection) => void
  onEdit: (collection: Collection) => void
  onClose: () => void
}

export function Details(props: Props) {
  const { game, data, status, hdr, running, closes, now, added, onAction, onFlag } = props
  const store = STORES[game.store]
  const genres = (game.genres ?? []).filter(isGenre)

  return (
    <aside className="details" aria-label={`Details for ${game.title}`}>
      <div className="details-top">
        <Hero game={game} findClip={props.findClip} note={props.clipNote} />
        <button type="button" className="icon-button details-close" aria-label="Close details" title="Close" onClick={props.onClose}><Icon name="close" /></button>
      </div>
      <div className="details-body">
        <h2>{game.title}</h2>
        <p className="tile-meta">
          <span className="badge">{storeLabel(game)}</span>
          <Installed game={game} running={running} />
        </p>

        <div className="details-actions">
          <button type="button" className={`button details-main ${closes ? '' : 'primary'}`} disabled={props.busy} onClick={() => (added && !game.installed ? added.onLocate() : onAction(game.installed ? 'play' : 'install'))}>
            <Icon name={closes ? 'close' : game.installed ? 'play' : added ? 'search' : 'installed'} />
            {closes ? 'Close game' : game.installed ? 'Play' : added ? 'Find the program' : 'Install'}
          </button>
          <button type="button" className="button square" aria-pressed={data.favourite === true} aria-label="Favourite" title={data.favourite ? 'Remove from favourites' : 'Add to favourites'} onClick={() => onFlag('favourite', !data.favourite)}>
            <Icon name="star" />
          </button>
          {(!added || game.launch?.steamAppId) && (
            <button type="button" className="button square" aria-label="Open store page" title={added ? 'Open its page on Steam' : 'Open store page'} onClick={() => onAction('openStorePage')}>
              <Icon name="open" />
            </button>
          )}
          <Menu
            label="More actions"
            items={[
              ...(game.installPath ? [{ label: 'Open folder', onSelect: () => onAction('openFolder') }] : []),
              { label: data.hidden ? 'Show in library' : 'Hide from library', onSelect: () => onFlag('hidden', !data.hidden) },
              ...(added ? [{ label: 'Change name or cover', onSelect: added.onChange }, { label: 'Choose another program', onSelect: added.onLocate }, { label: 'Remove from library', onSelect: added.onRemove }] : []),
              ...(game.installed && !added ? [{ label: `Uninstall in ${store.uninstalls.replace('the ', '')}`, onSelect: props.onUninstall }] : [])
            ]}
          />
        </div>
        <button type="button" className="button finished-toggle" aria-pressed={data.finished === true} onClick={() => onFlag('finished', !data.finished)}>
          <Icon name="flag" />
          {data.finished ? 'Finished' : 'Mark as finished'}
        </button>
        {props.onPrices && <button type="button" className="button finished-toggle" title="What it costs to keep it" onClick={props.onPrices}><Icon name="tag" />Compare prices</button>}
        {props.onMods && <button type="button" className="button finished-toggle" onClick={props.onMods}><Icon name="puzzle" />Mods</button>}
        {added && !game.installed && <p className="note">The program is not where it was. If you moved the game, choose it again. Its hours and collections stay.</p>}
        {status?.launcherInstalled === false && game.store !== 'gog' && (
          <p className="note">{capitalise(store.launcher)} was not found on this PC. You need it to install or play this game.</p>
        )}

        <dl className="facts">
          {game.released && <div><dt>Released</dt><dd>{formatReleased(game.released)}</dd></div>}
          {game.length && <div><dt>Length</dt><dd>{formatLength(game.length)}<small className="muted">What most Steam players spend</small></dd></div>}
          <div><dt>Playtime</dt><dd>{formatPlaytime(game.playtimeMinutes)}{game.countedSince && <small className="muted">Counted by this app since {formatDate(game.countedSince)}</small>}</dd></div>
          <div><dt>Last played</dt><dd>{formatLastPlayed(game, now)}</dd></div>
          <div><dt>Size</dt><dd>{game.installed ? formatSize(game.sizeBytes) : 'Not installed'}</dd></div>
          {game.modes && <div><dt>Players</dt><dd>{formatModes(game.modes)}</dd></div>}
          {game.vr && <div><dt>VR</dt><dd>{VR_DETAILS[game.vr]}</dd></div>}
          {game.indie !== undefined && <div><dt>Indie</dt><dd>{game.indie ? 'Yes' : 'No'}</dd></div>}
          {genres.length > 0 && <div><dt>Genre</dt><dd>{genres.join(', ')}</dd></div>}
          {game.installed && (
            <div>
              <dt>
                <label htmlFor="details-hdr">Turn on HDR to play</label>
                {hdr.from.length > 0 && <small id="details-hdr-from">{hdr.own && !hdr.on ? 'Off for this game only. ' : ''}On for {hdr.from.map((name) => `“${name}”`).join(', ')}</small>}
              </dt>
              <dd><input type="checkbox" role="switch" id="details-hdr" aria-describedby={hdr.from.length > 0 ? 'details-hdr-from' : undefined} checked={hdr.on} onChange={(event) => props.onHdr(event.target.checked)} /></dd>
            </div>
          )}
          {game.installed && props.focus && (
            <div>
              <dt>
                <label htmlFor="details-focus">Focus mode</label>
                <small id="details-focus-help">{data.noFocus ? 'Your other monitors stay on.' : 'Your other monitors go black.'}</small>
              </dt>
              <dd><input type="checkbox" role="switch" id="details-focus" aria-describedby="details-focus-help" checked={!data.noFocus} onChange={(event) => onFlag('noFocus', !event.target.checked)} /></dd>
            </div>
          )}
        </dl>

        {game.description && <p className="description">{game.description}</p>}

        <h3>Collections</h3>
        <ul className="memberships">
          {props.memberships.map(({ collection, because }) => {
            const { name, automatic } = collection
            return (
              <li key={name}>
                <Icon name={automatic ? 'automatic' : 'folder'} />
                <span className="membership">
                  <span title={name}>{name}</span>
                  {automatic && <small>{because.length > 0 ? because.map(describeRule).join(' · ') : 'Added by hand'}</small>}
                </span>
                {because.length > 0 && <button type="button" className="link" aria-label={`Edit rules of ${name}`} onClick={() => props.onEdit(collection)}>Edit rules</button>}
                <button type="button" className="icon-button" aria-label={`Remove from ${name}`} title="Remove" onClick={() => props.onRemove(collection)}><Icon name="close" /></button>
              </li>
            )
          })}
        </ul>
        <Menu label="Add to collection" className="button compact" items={props.addTo}><Icon name="plus" />Add to collection</Menu>
      </div>
    </aside>
  )
}
