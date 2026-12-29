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

it('leaves out a processor temperature that nothing on the PC can read', () => {
  const { cpuTemp: _, ...values } = EXAMPLE.values
  const html = renderToStaticMarkup(createElement(OverlayView, { config: { ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_GROUPS, { cpu: ['cpu', 'cpuTemp'] }) }, sample: { ...EXAMPLE, values } }))
  expect(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).toBe('CPU: 38 %')
})

it('is only text where nothing can be pressed', () => {
  const html = (press?: () => object) => renderToStaticMarkup(createElement(OverlayView, { config: DEFAULT_OVERLAY, sample: EXAMPLE, press }))
  expect(html(() => ({ role: 'button' }))).toMatch(/role="button"/)
  expect(html()).not.toMatch(/role=|tabindex=/)
})

it('puts something between the time of day and the session', () => {
  const html = renderToStaticMarkup(createElement(OverlayView, { config: { ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_OVERLAY.groups, { time: ['time', 'session'] }) }, sample: EXAMPLE }))
  expect(html).toMatch(/class="ov-value".*class="ov-value ov-session".*1h 23m/)
})
