import { useState } from 'react'
import type { Game, PickedGame, SearchResult, SteamOption } from '../../../shared/types'
import '../add-game.css'
import { Cover } from './Cover'
import { Dialog } from './Dialog'
import { Icon } from './Icon'

interface Props {
  /** A program that is about to be added, or a game that was added before. */
  subject: { picked: PickedGame; already?: string } | { game: Game }
  onFind: (title: string) => Promise<SearchResult>
  /** Gives what went wrong. */
  onSave: (title: string, appId: string | undefined) => Promise<string | undefined>
  onClose: () => void
}

const LONGEST_TITLE = 120

/** Shows which game a program seems to be, and lets the user say otherwise. */
export function AddGame({ subject, onFind, onSave, onClose }: Props) {
  const picked = 'picked' in subject ? subject.picked : undefined
  const game = 'game' in subject ? subject.game : undefined
  const current: SteamOption | undefined = game?.launch?.steamAppId ? { appId: game.launch.steamAppId, title: game.title, company: game.companies?.[0], coverUrl: game.coverUrl } : undefined
  const [options, setOptions] = useState<SteamOption[]>(picked?.options ?? (current ? [current] : []))
  // Only an exact match is chosen for the user.
  const [chosen, setChosen] = useState<string | undefined>(picked?.sure ? picked.options[0]?.appId : current?.appId)
  const [title, setTitle] = useState(picked?.title ?? game!.title)
  const [search, setSearch] = useState(picked?.title ?? game!.title)
  /** What was looked up last, for the text when nothing was found. */
  const [searched, setSearched] = useState(picked && !picked.offline ? picked.title : '')
  const [busy, setBusy] = useState<'search' | 'save'>()
  const [error, setError] = useState(picked?.offline ? 'Steam did not answer, so there are no suggestions. You can search again, or add the game with a name only.' : '')

  const find = async () => {
    const text = search.trim()
    if (!text || busy) return
    setBusy('search')
    setError('')
    const result = await onFind(text).catch((): SearchResult => ({ ok: false, error: 'Steam did not answer. Try again.' }))
    setBusy(undefined)
    if (!result.ok) return setError(result.error)
    setOptions(result.options)
    setSearched(text)
    if (!result.options.some(({ appId }) => appId === chosen)) setChosen(undefined)
  }
  const choose = (option: SteamOption | undefined) => {
    setChosen(option?.appId)
    if (option) setTitle(option.title)
    setError('')
  }
  const save = async () => {
    if (busy) return
    const name = title.trim()
    if (!name) return setError('Give the game a name.')
    setBusy('save')
    setError('')
    const problem = await onSave(name, chosen)
    // On success this window is gone.
    if (problem === undefined) return
    setBusy(undefined)
    setError(problem)
  }

  const heading = options.length === 0 ? 'Which game is it?' : picked?.sure && options === picked.options ? 'Is this it?' : 'Is it one of these?'
  return (
    <Dialog wide title={picked ? 'Add a game' : `Change ${game!.title}`} confirm={busy === 'save' ? 'Saving' : picked ? 'Add game' : 'Save'} error={error} onConfirm={() => void save()} onClose={onClose}>
      {picked && <p className="add-file"><Icon name="folder" /><span><strong>{picked.file}</strong> in {picked.folder}</span></p>}
      {'already' in subject && subject.already && <p className="add-known"><Icon name="warning" /><span>This program belongs to {subject.already}. You probably do not need to add it.</span></p>}

      <h3 className="add-heading">{heading}</h3>
      {options.length === 0 && searched && !busy && <p>Steam has no game called “{searched}”. Try a shorter name, or add it without a cover.</p>}
      <div className="add-options" role="radiogroup" aria-label={heading}>
        {options.map((option) => (
          <button key={option.appId} type="button" role="radio" aria-checked={chosen === option.appId} className="add-option" onClick={() => choose(option)}>
            <span className="add-cover">
              <Cover game={{ id: `steam:${option.appId}`, title: option.title, coverUrl: option.coverUrl }} />
              {chosen === option.appId && <span className="add-tick"><Icon name="check" /></span>}
            </span>
            <span className="add-title" title={option.title}>{option.title}</span>
            <small>{[option.year, option.company].filter(Boolean).join(' · ')}</small>
          </button>
        ))}
        <button type="button" role="radio" aria-checked={chosen === undefined} className="add-option" onClick={() => choose(undefined)}>
          <span className="add-cover">
            <span className="add-none"><Icon name="close" /></span>
            {chosen === undefined && <span className="add-tick"><Icon name="check" /></span>}
          </span>
          <span className="add-title">{options.length > 0 ? 'None of these' : 'Not on Steam'}</span>
          <small>Name only, no cover</small>
        </button>
      </div>

      <div className="add-search">
        <label className="field">
          Look for another name on Steam
          <input value={search} maxLength={LONGEST_TITLE} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void find() } }} />
        </label>
        <button type="button" className="button" disabled={busy !== undefined || !search.trim()} onClick={() => void find()}><Icon name="search" />{busy === 'search' ? 'Searching' : 'Search'}</button>
      </div>
      <label className="field add-name">
        Name in your library
        <input value={title} maxLength={LONGEST_TITLE} onChange={(event) => { setTitle(event.target.value); setError('') }} />
      </label>
      {picked && <p className="add-note">Playtime counts from now on, whenever you start the game from here.</p>}
    </Dialog>
  )
}
