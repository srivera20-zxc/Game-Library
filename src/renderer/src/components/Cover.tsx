import { useState } from 'react'
import type { Game } from '../../../shared/types'
import { hueFor } from '../format'

/** The first address that loads, or null once all have failed. */
function useImage(urls: (string | undefined)[]): [string | undefined, () => void] {
  const [failed, setFailed] = useState<string[]>([])
  const url = urls.find((candidate) => candidate?.startsWith('https://') && !failed.includes(candidate))
  return [url, () => url && setFailed((all) => [...all, url])]
}

export function Cover({ game, titled = true, eager = false }: { game: Game; titled?: boolean; eager?: boolean }) {
  const [url, fail] = useImage([game.coverUrl])
  return (
    <span className="cover" style={{ '--hue': hueFor(game.id) } as React.CSSProperties}>
      {titled && <span className="cover-title" aria-hidden="true">{game.title}</span>}
      {url && <img key={url} src={url} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} referrerPolicy="no-referrer" onError={fail} />}
    </span>
  )
}

export function Hero({ game }: { game: Game }) {
  const [url, fail] = useImage([game.heroUrl, game.coverUrl])
  return (
    <div className="hero" style={{ '--hue': hueFor(game.id) } as React.CSSProperties}>
      {url && <img key={url} src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={fail} />}
    </div>
  )
}
