import type { CoverEffect } from '../../shared/covers'

/** Covers stay dark this long after a scroll, so that scrolling costs nothing more. */
const AFTER_SCROLL_MS = 150
/** At least as long as in shine.css. */
const fadeMs = (effect: CoverEffect) => (effect === 'glow' ? 400 : 300)

const light = (tile: HTMLElement) => tile.querySelector<HTMLElement>('.shine > span')!

const effectOf = (tile: HTMLElement) => tile.closest<HTMLElement>('[data-effect]')!.dataset.effect as CoverEffect

/** The angle nearest to `last` that points the same way as `next`, so that the light never turns the long way round. */
export const nearestAngle = (last: number, next: number): number => last + ((((next - last) % 360) + 540) % 360) - 180

/** What follows the pointer: one style for each frame. x and y are pixels in the cover. */
const FOLLOW: Partial<Record<CoverEffect, (tile: HTMLElement, x: number, y: number, width: number, height: number) => void>> = {
  sweep: (tile, x, y) => { light(tile).style.transform = `translate(${x}px, ${y}px)` },
  tilt: (tile, x, y, width, height) => {
    const from = (at: number, size: number) => Math.max(-1, Math.min(1, (at / size) * 2 - 1))
    tile.querySelector<HTMLElement>('.tile-cover')!.style.cssText = `--x: ${from(x, width)}; --y: ${from(y, height)}`
  },
  edge: (tile, x, y, width, height) => {
    const { dataset, style } = light(tile)
    dataset.angle = String(nearestAngle(Number(dataset.angle ?? 0), (Math.atan2(y - height / 2, x - width / 2) * 180) / Math.PI))
    style.transform = `rotate(${dataset.angle}deg)`
  }
}

/** Lights the cover under the pointer. Nothing here goes through React, so moving the pointer draws no games again. */
export function coverLight() {
  let lit: { tile: HTMLElement; effect: CoverEffect; box?: DOMRect; x: number; y: number } | undefined
  let frame = 0
  let scrolledAt = -AFTER_SCROLL_MS

  /** The glow is the cover once more, blurred. Only a lit cover has that copy. */
  const fill = (tile: HTMLElement) => light(tile).replaceChildren(tile.querySelector('.cover')!.cloneNode(true))
  const follow = () => {
    frame = 0
    if (!lit) return
    const { tile, effect, x, y } = lit
    const { left, top, width } = (lit.box ??= tile.getBoundingClientRect())
    FOLLOW[effect]?.(tile, x - left, y - top, width, width * 1.5)
  }
  const leave = () => {
    if (!lit) return
    const { tile, effect } = lit
    lit = undefined
    tile.dataset.lit = 'fading'
    setTimeout(() => {
      if (tile.dataset.lit !== 'fading') return
      delete tile.dataset.lit
      if (effect === 'glow' && !tile.matches(':focus-visible')) light(tile).replaceChildren()
    }, fadeMs(effect))
  }
  const show = (tile: HTMLElement, x: number, y: number) => {
    if (lit?.tile !== tile) {
      leave()
      const effect = effectOf(tile)
      if (effect === 'glow') fill(tile)
      tile.dataset.lit = 'on'
      lit = { tile, effect, x, y }
    }
    Object.assign(lit, { x, y })
    // A fast mouse moves several times in one frame.
    if (FOLLOW[lit.effect]) frame ||= requestAnimationFrame(follow)
  }
  return {
    show,
    leave,
    move: ({ target, clientX, clientY }: { target: EventTarget; clientX: number; clientY: number }) => {
      if (performance.now() - scrolledAt < AFTER_SCROLL_MS) return
      const tile = (target as Element).closest<HTMLElement>('[data-effect] .tile')
      if (tile) show(tile, clientX, clientY)
      else leave()
    },
    scrolled: () => {
      leave()
      scrolledAt = performance.now()
    },
    /** With the keyboard, shine.css shows a still light. */
    focus: ({ target }: { target: EventTarget }) => {
      if (target instanceof HTMLElement && target.matches('.tile:focus-visible') && effectOf(target) === 'glow') fill(target)
    },
    blur: ({ target }: { target: EventTarget }) => {
      if (target instanceof HTMLElement && target.matches('.tile') && target !== lit?.tile) light(target).replaceChildren()
    },
    /** The covers may be in another place now. */
    moved: () => { if (lit) lit.box = undefined }
  }
}
