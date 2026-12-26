/** Follows the pointer from a press until it is let go, wherever it goes. `onEnd` gets nothing when the drag was called off. */
export function followDrag(onMove: (event: PointerEvent) => void, onEnd: (event?: PointerEvent) => void): void {
  const listening = new AbortController()
  const { signal } = listening
  const end = (event?: PointerEvent): void => {
    listening.abort()
    onEnd(event)
  }
  window.addEventListener('pointermove', onMove, { signal })
  window.addEventListener('pointerup', end, { signal })
  window.addEventListener('pointercancel', () => end(), { signal })
  window.addEventListener('blur', () => end(), { signal })
  // Escape calls it off, without closing the page behind.
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopImmediatePropagation()
    end()
  }, { signal, capture: true })
}
