import { useMemo, useState, type FocusEvent } from 'react'
import { COVER_EFFECT_NAMES, COVER_EFFECTS } from '../../../shared/covers'
import type { LibraryApi, LibrarySnapshot } from '../../../shared/types'
import { coverLight } from '../shine'
import type { Run } from '../useLibrary'
import { Cover } from './Cover'
import { Icon } from './Icon'
import { Part } from './SettingsParts'

/** The covers do what the library's do, so that each choice shows itself. */
export function CoverEffects({ api, snapshot, run }: { api: LibraryApi; snapshot: LibrarySnapshot; run: Run }) {
  const { games, userData, settings: { coverEffect = 'glow' } } = snapshot
  const sample = useMemo(() => games.find(({ id, coverUrl }) => coverUrl && !userData[id]?.hidden) ?? { id: 'sample', title: '' }, [games, userData])
  const [shine] = useState(coverLight)
  const onFocus = ({ target, currentTarget }: FocusEvent<HTMLElement>) => {
    if (!target.matches(':focus-visible')) return
    const { left, top, width } = currentTarget.getBoundingClientRect()
    shine.show(currentTarget, left + width * 0.7, top + width * 0.4)
  }
  return (
    <Part className="cover-effects" words="cover animation hover mouse glow light sweep tilt edge">
      <h3 id="cover-effects-title">Cover animation</h3>
      <div role="radiogroup" aria-labelledby="cover-effects-title" onMouseMove={shine.move} onMouseLeave={shine.leave} onWheel={shine.leave}>
        {COVER_EFFECT_NAMES.map((id) => (
          <div key={id} data-effect={id === 'off' ? undefined : id}>
            <label className="tile" onFocus={id === 'off' ? undefined : onFocus} onBlur={shine.leave}>
              <span className="tile-cover">
                <Cover game={sample} titled={false} eager />
                {id !== 'off' && <span className="shine"><span /></span>}
              </span>
              <input type="radio" name="coverEffect" value={id} checked={coverEffect === id} onChange={() => void run(`coverEffect:${id}`, () => api.updateSettings({ coverEffect: id }))} />
              <span className="theme-name">{COVER_EFFECTS[id]}{coverEffect === id && <Icon name="check" />}</span>
            </label>
          </div>
        ))}
      </div>
    </Part>
  )
}
