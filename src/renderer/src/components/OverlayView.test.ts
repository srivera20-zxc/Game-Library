import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { DEFAULT_GROUPS, DEFAULT_OVERLAY, EXAMPLE, showOnly, type Metric } from '../../../shared/overlay'
import { OverlayView } from './OverlayView'

const line = (fps: Metric[], generating: boolean) =>
  renderToStaticMarkup(createElement(OverlayView, { config: { ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_GROUPS, { fps, cpu: ['cpu'] }) }, sample: { ...EXAMPLE, generating } })).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

it('shows the real frame rate only while frames are generated, and leaves nothing behind', () => {
  expect(line(['fps', 'real', 'low'], true)).toBe('FPS: 118 real 59 1% 87 CPU: 38 %')
  expect(line(['fps', 'real', 'low'], false)).toBe('FPS: 118 1% 87 CPU: 38 %')
  expect(line(['real'], false)).toBe('CPU: 38 %')
})
