import { useRef, useState, type MouseEvent } from 'react'
import { normalise, type Automatic } from '../../../shared/collections'
import type { Game } from '../../../shared/types'
import { exceptionOf, type Exception, type NotInCollection, type UserData } from '../library'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { Icon } from './Icon'
import type { Anchor } from './Popup'
import { WhyLeftOut } from './WhyLeftOut'

interface Props {
  name: string
  automatic: Automatic
  games: NotInCollection
  userData: UserData
  now: number
  onSave: (choices: Map<string, Exception>) => void
  onClose: () => void
}

/** A catalogue of the games that are not in an automatic collection. A click forces one in. */
export function ExcludedGames({ name, automatic, userData, now, games: { removed, leftOut, forced }, onSave, onClose }: Props) {
  const [before] = useState(() => new Set(forced.map(({ id }) => id)))
  const [inside, setInside] = useState<ReadonlySet<string>>(before)
  const [tab, setTab] = useState<'excluded' | 'forced'>('excluded')
  const [search, setSearch] = useState('')
  const [why, setWhy] = useState<{ game: Game; anchor: Anchor }>()
  const opener = useRef<HTMLElement | null>(null)

  const explain = (event: MouseEvent<HTMLElement>, game: Game) => {
    event.preventDefault()
    opener.current = event.currentTarget
    const { clientX: x, clientY: y } = event
    // The keyboard gives no position of its own.
    setWhy({ game, anchor: event.button === 2 ? { left: x, right: x, top: y, bottom: y } : event.currentTarget.getBoundingClientRect() })
  }

  const toggle = (id: string) =>
    setInside((old) => {
      const next = new Set(old)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const save = () => {
    const changed = [...removed, ...leftOut, ...forced].filter(({ id }) => inside.has(id) !== before.has(id))
    onSave(new Map(changed.map(({ id }) => [id, inside.has(id) ? 'in' : 'rules'])))
  }

  const wanted = normalise(search)
  const groups = (tab === 'excluded' ? [{ title: 'Removed by you', games: removed }, { title: 'Left out by the rules', games: leftOut }] : [{ title: 'Always included', games: forced }])
    .map((group) => ({ ...group, games: group.games.filter(({ title }) => normalise(title).includes(wanted)) }))
    .filter(({ games }) => games.length > 0)

  return (
    <Dialog wide title={`Excluded from “${name}”`} confirm="Save" onConfirm={save} onClose={onClose}>
      <div className="excluded-bar">
        <div className="segmented words" role="group" aria-label="Show">
          <button type="button" aria-pressed={tab === 'excluded'} onClick={() => setTab('excluded')}>Excluded</button>
          <button type="button" aria-pressed={tab === 'forced'} onClick={() => setTab('forced')}>Always included</button>
        </div>
        <div className="search">
          <Icon name="search" />
          {/* Enter would save and close the window. */}
          <input data-autofocus type="text" aria-label="Search these games" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} />
        </div>
      </div>
      <p className="muted">{tab === 'excluded' ? 'Click a game to force it into this collection, or right-click it to see why it is left out.' : 'You forced these in. Click one to let the rules decide again.'}</p>
      {groups.length === 0 && <p className="excluded-none">{wanted ? 'No games match your search.' : tab === 'excluded' ? 'No games are excluded.' : 'No games are forced in.'}</p>}
      {groups.map(({ title, games }) => (
        <section key={title} className="excluded-group" aria-label={title}>
          <h3>{title}</h3>
          <div className="excluded-grid">
            {games.map((game) => (
              <button key={game.id} type="button" className="excluded-game" title={game.title} aria-label={game.title} aria-pressed={inside.has(game.id)} onClick={() => toggle(game.id)} onContextMenu={(event) => explain(event, game)}>
                <span className="excluded-cover">
                  <Cover game={game} />
                  {inside.has(game.id) && <span className="excluded-mark"><Icon name="check" />Included</span>}
                </span>
                <span className="excluded-title">{game.title}</span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {why && (
        <WhyLeftOut
          key={`${why.game.id} ${why.anchor.left} ${why.anchor.top}`}
          {...why}
          {...{ automatic, now, opener }}
          data={userData[why.game.id]}
          exception={exceptionOf(name, userData[why.game.id])}
          inside={inside.has(why.game.id)}
          onToggle={() => toggle(why.game.id)}
          onClose={(refocus) => {
            setWhy(undefined)
            if (refocus) opener.current?.focus()
          }}
        />
      )}
    </Dialog>
  )
}
