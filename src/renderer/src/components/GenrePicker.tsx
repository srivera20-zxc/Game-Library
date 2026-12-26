import { useState } from 'react'
import { normalise, sameName } from '../../../shared/collections'
import type { GenreCount } from '../library'
import { Icon } from './Icon'

/** Other words people search for. */
const ALSO: Record<string, string> = { 'role-playing': 'rpg', fps: 'first person shooter', rts: 'real time strategy', moba: 'battle arena' }

interface Props {
  options: GenreCount[]
  /** Whether any game in the library has a genre. */
  known: boolean
  selected: string[]
  onChange: (genres: string[]) => void
  autoFocus?: boolean
}

export function GenrePicker({ options, known, selected, onChange, autoFocus }: Props) {
  const [query, setQuery] = useState('')
  const gone = selected.filter((name) => !options.some((option) => sameName(option.name, name))).map((name) => ({ name, count: 0 }))
  const words = normalise(query)
  const found = [...gone, ...options].filter(({ name }) => normalise(`${name} ${ALSO[name.toLowerCase()] ?? ''}`).includes(words))
  const isOn = (name: string) => selected.some((other) => sameName(other, name))
  const toggle = (name: string) => onChange(isOn(name) ? selected.filter((other) => !sameName(other, name)) : [...selected, name])

  if (options.length === 0 && gone.length === 0) return <p className="muted">{known ? 'No games are left to choose genres from.' : 'No genres are known yet. They arrive when your stores sync.'}</p>
  return (
    <div className="genre-picker">
      <div className="search">
        <Icon name="search" />
        <input
          type="text"
          aria-label="Search genres"
          placeholder="Search genres"
          data-autofocus={autoFocus || undefined}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return
            event.preventDefault()
            if (words && found[0]) toggle(found[0].name)
          }}
        />
      </div>
      <ul className="genre-list">
        {found.map(({ name, count }) => (
          <li key={name}>
            <label className="check">
              <input type="checkbox" checked={isOn(name)} onChange={() => toggle(name)} />
              <span>{name}</span>
              <span className="nav-count" aria-label={`${count} games`}>{count.toLocaleString('en')}</span>
            </label>
          </li>
        ))}
        {found.length === 0 && <li className="muted">No genre matches “{query.trim()}”.</li>}
      </ul>
    </div>
  )
}
