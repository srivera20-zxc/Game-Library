import type { CSSProperties } from 'react'
import { ACCENT_NAMES, ACCENTS, THEME_NAMES, THEMES, type Accent, type Theme, type ThemeChoice } from '../../../shared/themes'
import type { LibraryApi, Settings } from '../../../shared/types'
import type { Run } from '../useLibrary'
import { Icon } from './Icon'
import { Part } from './SettingsParts'

/** Colours for the covers in the small pictures, as covers without art have them. */
const HUES = [205, 28, 330, 150, 265, 48]

const CHOICES: { id: ThemeChoice; name: string; shows: Theme[] }[] = [
  ...THEME_NAMES.map((id) => ({ id, name: THEMES[id].name, shows: [id] })),
  { id: 'system', name: 'Match Windows', shows: ['graphite', 'light'] }
]

export function Appearance({ api, settings, shown, run }: { api: LibraryApi; settings: Settings; shown: Theme; run: Run }) {
  const { theme = 'graphite', accent = 'own' } = settings
  // Each choice has a key of its own, so that none is lost when the arrow keys run through them.
  const choose = (patch: { theme: ThemeChoice } | { accent: Accent }) => void run(`look:${JSON.stringify(patch)}`, () => api.updateSettings(patch))
  return (
    <Part className="appearance" words="theme accent colour dark light graphite windows">
      <div role="radiogroup" aria-label="Theme" className="themes">
        {CHOICES.map(({ id, name, shows }) => (
          <label key={id} className="theme-choice">
            <input type="radio" name="theme" value={id} checked={theme === id} onChange={() => choose({ theme: id })} />
            <span className="theme-pictures" aria-hidden="true">{shows.map((each) => <Picture key={each} theme={each} accent={accent} />)}</span>
            <span className="theme-name">{name}{theme === id && <Icon name="check" />}</span>
          </label>
        ))}
      </div>
      <h3 id="accent-title">Accent colour</h3>
      <div role="radiogroup" aria-labelledby="accent-title" className="accents">
        {ACCENT_NAMES.map((id) => (
          <label key={id} className="chip accent-choice">
            <input type="radio" name="accent" value={id} checked={accent === id} onChange={() => choose({ accent: id })} />
            {/* Accents have another shade in Light, so the dot needs the theme as well. */}
            <span className="accent-dot" data-theme={shown} data-accent={id}>{accent === id && <Icon name="check" />}</span>
            <span>{ACCENTS[id]}</span>
          </label>
        ))}
      </div>
    </Part>
  )
}

/** The app in small. Its colours come from `data-theme`, whatever the page itself uses. */
function Picture({ theme, accent }: { theme: Theme; accent: Accent }) {
  return (
    <span className="theme-picture" data-theme={theme} data-accent={accent}>
      <span className="picture-sidebar"><i /><i /><i /><i /></span>
      <span className="picture-main">
        <span className="picture-toolbar"><i /><i /></span>
        <span className="picture-covers">{HUES.map((hue) => <i key={hue} style={{ '--hue': hue } as CSSProperties} />)}</span>
      </span>
    </span>
  )
}
