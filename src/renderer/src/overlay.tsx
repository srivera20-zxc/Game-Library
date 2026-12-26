import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { OverlayBridge } from '../../preload/overlay'
import type { OverlayConfig, Sample } from '../../shared/overlay'
import { addSample, NO_HISTORY, OverlayView, type History } from './components/OverlayView'
import './overlay.css'
import './overlay-page.css'

const { overlay } = window as unknown as { overlay: OverlayBridge }

function Page() {
  const [config, setConfig] = useState<OverlayConfig>()
  const [{ sample, history }, setShown] = useState<{ sample?: Sample; history: History }>({ history: NO_HISTORY })
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    overlay.start(setConfig, (next) => setShown((old) => ({ sample: next, history: addSample(old.history, next) })))
    // The window is only as large as the overlay, so that it covers as little of the game as possible.
    const watcher = new ResizeObserver(() => {
      const { width, height } = ref.current!.getBoundingClientRect()
      overlay.resize(Math.ceil(width), Math.ceil(height))
    })
    watcher.observe(ref.current!)
    return () => watcher.disconnect()
  }, [])
  return <div ref={ref} className="page">{config && <OverlayView config={config} sample={sample} history={history} />}</div>
}

createRoot(document.getElementById('root')!).render(<Page />)
