import type { ReactNode } from 'react'
import type { HintKey, PadFamily } from '../controller'

// Drawn as lines, not as text, so that the buttons they lie on keep their names.
const LETTERS = {
  a: 'm8 16.7 4-9.4 4 9.4M9.4 13.6h5.2',
  b: 'M9 7.3h3.2a2.3 2.3 0 0 1 0 4.6H9zm0 4.6h3.7a2.4 2.4 0 0 1 0 4.8H9z',
  x: 'm8.2 7.3 7.6 9.4m0-9.4-7.6 9.4',
  y: 'm8 7.3 4 5 4-5m-4 5v4.4'
}
const SHAPES = {
  a: 'm7.8 7.8 8.4 8.4m0-8.4-8.4 8.4',
  b: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z',
  x: 'M7.7 7.7h8.6v8.6H7.7z',
  y: 'm12 6.6 5.3 9H6.7z'
}
const L = 'M10.5 7.8v8.4h4.3'
const SIDES = { lb: 'M18.5 7.8h2.9a2 2 0 0 1 0 4h-2.9zm0 4h3.3a2.2 2.2 0 0 1 0 4.4h-3.3z', rb: 'M17.5 7.8h2.9a2 2 0 0 1 0 4h-2.9zm0 4h3.3a2.2 2.2 0 0 1 0 4.4h-3.3z' }
const R = 'M9.5 16.2V7.8h3a2.4 2.4 0 0 1 0 4.8h-3m2.8 0 2.9 3.6'
const ONE = 'M18.4 9.6 21 7.8v8.4'
const LEFT_SHELL = 'M12 3.5h13a4 4 0 0 1 4 4v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4v-4a9 9 0 0 1 9-9z'
const RIGHT_SHELL = 'M20 3.5H7a4 4 0 0 0-4 4v9a4 4 0 0 0 4 4h18a4 4 0 0 0 4-4v-4a9 9 0 0 0-9-9z'
const CROSS = 'M9.2 1.5h5.6a1 1 0 0 1 1 1v5.7h5.7a1 1 0 0 1 1 1v5.6a1 1 0 0 1-1 1h-5.7v5.7a1 1 0 0 1-1 1H9.2a1 1 0 0 1-1-1v-5.7H2.5a1 1 0 0 1-1-1V9.2a1 1 0 0 1 1-1h5.7V2.5a1 1 0 0 1 1-1z'
const ARROWS = { sides: 'M6.2 10.3 4.5 12l1.7 1.7M17.8 10.3l1.7 1.7-1.7 1.7', upDown: 'M10.3 6.2 12 4.5l1.7 1.7M10.3 17.8l1.7 1.7 1.7-1.7' }

const disc = <circle className="pad-shell" cx="12" cy="12" r="10" />

function draw(button: HintKey, playStation: boolean): ReactNode {
  switch (button) {
    case 'a': case 'b': case 'x': case 'y':
      return <>{disc}<path d={(playStation ? SHAPES : LETTERS)[button]} /></>
    case 'lb': return <><path className="pad-shell" d={LEFT_SHELL} /><path d={L + (playStation ? ONE : SIDES.lb)} /></>
    case 'rb': return <><path className="pad-shell" d={RIGHT_SHELL} /><path d={R + (playStation ? ONE : SIDES.rb)} /></>
    // Options is a small upright pill, and its three lines are printed above it.
    case 'menu': return playStation
      ? <><rect className="pad-shell" x="7.5" y="10.5" width="9" height="11.5" rx="4.5" /><path className="pad-print" d="M8 2.5h8M8 5.2h8M8 7.9h8" /></>
      : <>{disc}<path d="M7.5 8.5h9M7.5 12h9M7.5 15.5h9" /></>
    case 'move': return <><path className="pad-shell" d={CROSS} /><path className="pad-small" d={ARROWS.sides + ARROWS.upDown} /></>
    case 'sides': return <><path className="pad-shell" d={CROSS} /><path className="pad-small" d={ARROWS.sides} /></>
    // The right stick, up and down.
    case 'scroll': return <><circle className="pad-shell" cx="12" cy="12" r="7" /><path className="pad-small" d="M10.2 15V9h2.2a1.7 1.7 0 0 1 0 3.4h-2.2m2.1 0 1.9 2.6" /><path className="pad-print" d="M9.8 2.8 12 .9l2.2 1.9M9.8 21.2l2.2 1.9 2.2-1.9" /></>
  }
}

/** A button of the controller, as it looks on an Xbox or a PlayStation one. */
export function PadIcon({ button, family }: { button: HintKey; family: PadFamily }) {
  const wide = button === 'lb' || button === 'rb'
  return <svg className="pad-icon" data-button={button} data-family={family} viewBox={wide ? '0 0 32 24' : '0 0 24 24'} aria-hidden="true">{draw(button, family === 'playstation')}</svg>
}
