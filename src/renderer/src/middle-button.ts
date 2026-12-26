/** Moving less than this is still a click. */
const DRAG_PX = 10
/** Pixels per second, for each pixel that the pointer is away from where it was pressed. */
const SPEED = 8

export const scrollSpeed = (distance: number): number => Math.sign(distance) * Math.max(0, Math.abs(distance) - DRAG_PX) * SPEED

/**
 * Follows a press of the middle button: letting go is a click, and dragging scrolls.
 * The browser's own click is lost when the wheel turns a little under the finger, because the release then lands on something else.
 * Returns how to stop.
 */
export function followMiddleButton(view: HTMLElement, press: { clientX: number; clientY: number }, onClick: () => void): () => void {
  let distance = 0
  let frame = 0
  const stop = (): void => {
    listening.abort()
    cancelAnimationFrame(frame)
    delete view.dataset.dragging
  }
  const listening = new AbortController()
  const { signal } = listening
  const scroll = (): void => {
    let top = view.scrollTop
    let last = performance.now()
    const step = (now: number): void => {
      // Kept apart from scrollTop, which rounds small steps away.
      top = Math.max(0, Math.min(view.scrollHeight - view.clientHeight, top + (scrollSpeed(distance) * Math.max(0, now - last)) / 1000))
      last = now
      view.scrollTop = top
      frame = requestAnimationFrame(step)
    }
    view.dataset.dragging = 'true'
    frame = requestAnimationFrame(step)
  }
  window.addEventListener('mousemove', ({ clientX, clientY }) => {
    distance = clientY - press.clientY
    if (!frame && Math.hypot(clientX - press.clientX, distance) > DRAG_PX) scroll()
  }, { signal })
  window.addEventListener('mouseup', ({ button }) => {
    if (button !== 1) return
    const dragged = frame !== 0
    stop()
    if (!dragged) onClick()
  }, { signal })
  window.addEventListener('blur', stop, { signal })
  return stop
}
