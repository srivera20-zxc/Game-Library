import { useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { offsetIn } from '../../main/overlay/place'
import type { OverlayBridge } from '../../preload/overlay'
import type { OverlayConfig, Sample } from '../../shared/overlay'
import { OverlayView } from './components/OverlayView'
import './overlay.css'
import './overlay-page.css'

const { overlay } = window as unknown as { overlay: OverlayBridge }

function Page() {
  const [config, setConfig] = useState<OverlayConfig>()
  const [sample, setSample] = useState<Sample>()
  const ref = useRef<HTMLDivElement>(null)
  const spot = config?.spot
  useLayoutEffect(() => {
    if (!spot) return
    const page = ref.current!
    const align = (): void => { page.style.left = `${offsetIn(spot, Math.ceil(page.getBoundingClientRect().width), window.innerWidth)}px` }
    const watcher = new ResizeObserver(align)
    watcher.observe(page)
    window.addEventListener('resize', align)
    return () => {
      watcher.disconnect()
      window.removeEventListener('resize', align)
    }
  }, [spot])
  useLayoutEffect(() => {
    overlay.start(setConfig, setSample)
    // The window is hardly larger than the overlay, so that it covers as little of the game as possible.
    const watcher = new ResizeObserver(() => {
      const { width, height } = ref.current!.getBoundingClientRect()
      overlay.resize(Math.ceil(width), Math.ceil(height))
    })
    watcher.observe(ref.current!)
    return () => watcher.disconnect()
  }, [])
  // A line that is too long for the screen continues on the next one.
  return <div ref={ref} className="page" style={{ maxWidth: window.screen.width }}>{config && <OverlayView config={config} sample={sample} />}</div>
}

createRoot(document.getElementById('root')!).render(<Page />)
