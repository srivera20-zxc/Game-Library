import { useEffect, useRef, useState } from 'react'
import type { Game } from '../../../shared/types'
import { hueFor } from '../format'

/** The first address that loads, or null once all have failed. */
export function useImage(urls: (string | undefined)[]): [string | undefined, () => void] {
  const [failed, setFailed] = useState<string[]>([])
  const url = urls.find((candidate) => candidate?.startsWith('https://') && !failed.includes(candidate))
  return [url, () => url && setFailed((all) => [...all, url])]
}

export function Cover({ game, titled = true, eager = false }: { game: Pick<Game, 'id' | 'title' | 'coverUrl'>; titled?: boolean; eager?: boolean }) {
  const [url, fail] = useImage([game.coverUrl])
  return (
    <span className="cover" style={{ '--hue': hueFor(game.id) } as React.CSSProperties}>
      {titled && <span className="cover-title" aria-hidden="true">{game.title}</span>}
      {url && <img key={url} src={url} alt="" loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} referrerPolicy="no-referrer" onError={fail} />}
    </span>
  )
}

/** Wait a little, so that going quickly through games downloads nothing. */
const CLIP_DELAY_MS = 500

/** Plays above the picture once it can. It rests while the user is in another window, because this one may then be covered. */
function Clip({ url }: { url: string }) {
  const video = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const update = () => {
      if (document.hidden || !document.hasFocus()) video.current?.pause()
      else void video.current?.play().catch(() => undefined)
    }
    update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    return () => {
      document.removeEventListener('visibilitychange', update)
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
    }
  }, [])
  return <video ref={video} className={ready ? 'hero-clip ready' : 'hero-clip'} src={url} muted loop playsInline disablePictureInPicture disableRemotePlayback aria-hidden="true" tabIndex={-1} onPlaying={() => setReady(true)} onError={() => setReady(false)} />
}

/** `findClip`: only when the user wants moving pictures. */
export function Hero({ game, findClip, note }: { game: Game; findClip?: (gameId: string) => Promise<string | undefined>; note?: string }) {
  const [clip, setClip] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!findClip) return setClip(undefined)
    let current = true
    const timer = setTimeout(() => void findClip(game.id).then((url) => current && url && setClip({ id: game.id, url }), () => undefined), CLIP_DELAY_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [game.id, findClip])
  const [url, fail] = useImage([game.heroUrl, game.coverUrl])
  return (
    <div className="hero" style={{ '--hue': hueFor(game.id) } as React.CSSProperties}>
      {url && <img key={url} src={url} alt="" draggable={false} referrerPolicy="no-referrer" onError={fail} />}
      {clip?.id === game.id && <Clip key={clip.url} url={clip.url} />}
      {note && <p className="hero-note">{note}</p>}
    </div>
  )
}
