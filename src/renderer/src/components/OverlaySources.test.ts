import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { SourceCheck } from '../../../shared/sources'
import { advise } from '../source-advice'
import { SourcesCard, WarningLine } from './OverlaySources'

const good: SourceCheck = { programs: { afterburner: 'running', rivatuner: 'running', hwinfo: 'missing', coretemp: 'missing' }, recording: 'allowed' }
const closed: SourceCheck = { ...good, programs: { ...good.programs, afterburner: 'closed' } }
const card = (check?: SourceCheck) => renderToStaticMarkup(createElement(SourcesCard, { report: check && advise(check, undefined), onFix: () => undefined, onCheck: () => undefined }))
const warning = (check: SourceCheck) => renderToStaticMarkup(createElement(WarningLine, { problems: advise(check, undefined).problems }))

it('is one line with closed details when all is well', () => {
  expect(card(good)).toMatch(/role="status">This PC has what your numbers need\.<\/p><details class="src-details">/)
  expect(card(good)).not.toContain('<ol>')
  expect(warning(good)).toBe('<div role="status"></div>')
})
it('shows a problem with its steps and its button outside the details', () => {
  const [problem] = card(closed).split('<details')
  expect(problem).toMatch(/<h3>.*Processor temperature cannot be read<\/h3>.*<ol><li>.*<button type="button"[^>]*>Start MSI Afterburner<\/button>.*Check again/s)
  expect(warning(closed)).toMatch(/Processor temperature cannot be read.*it is not open.*How to fix it/s)
})
it('offers another try in plain sight when the look failed', () => {
  const html = renderToStaticMarkup(createElement(SourcesCard, { report: advise(undefined, undefined), onFix: () => undefined, onCheck: () => undefined }))
  expect(html.split('<details')[0]).toContain('Check again</button>')
  expect(html.match(/Check again<\/button>/g)).toHaveLength(1)
})
it('claims nothing before it has looked', () => {
  expect(card()).toContain('Looking at this PC')
  expect(card()).not.toContain('<details')
})
