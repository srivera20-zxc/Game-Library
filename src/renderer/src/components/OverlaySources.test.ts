import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { SourceCheck } from '../../../shared/sources'
import { advise } from '../source-advice'
import { SourcesCard, WarningLine } from './OverlaySources'

const good: SourceCheck = { programs: { afterburner: 'running', rivatuner: 'running', hwinfo: 'missing', coretemp: 'missing' }, recording: 'allowed' }
const closed: SourceCheck = { ...good, programs: { ...good.programs, afterburner: 'closed' } }
const card = (check?: SourceCheck) => renderToStaticMarkup(createElement(SourcesCard, { report: check && advise(check, undefined), onFix: () => undefined, onCheck: () => undefined }))
const warning = (check: SourceCheck) => renderToStaticMarkup(createElement(WarningLine, { problems: advise(check, undefined).problems, onShow: () => undefined }))

it('names each source without steps when all is well', () => {
  expect(card(good)).toMatch(/Frame rate<\/h3><p class="src-from">RivaTuner<\/p>.*Processor temperature<\/h3><p class="src-from">MSI Afterburner<\/p>/s)
  expect(card(good)).not.toContain('<ol>')
  expect(warning(good)).toBe('<div role="status"></div>')
})
it('shows a problem with its steps and its button in the row of that number', () => {
  const problem = card(closed).split('<li key').join('').split('data-state="problem"')[1]
  expect(problem).toMatch(/Processor temperature<\/h3>.*it is not open.*Needs a fix.*<ol><li>.*<button type="button"[^>]*>Start MSI Afterburner<\/button>/s)
  expect(warning(closed)).toMatch(/Processor temperature cannot be read.*it is not open.*How to fix it/s)
})
it('offers another try in plain sight when the look failed', () => {
  const html = renderToStaticMarkup(createElement(SourcesCard, { report: advise(undefined, undefined), onFix: () => undefined, onCheck: () => undefined }))
  expect(html.match(/Check again<\/button>/g)).toHaveLength(1)
})
it('claims nothing before it has looked', () => {
  expect(card()).toContain('Looking at this PC')
  expect(card()).not.toContain('src-row')
})

it('says in its closed line whether something needs a fix', () => {
  expect(card(good)).toMatch(/category-summary ">All set</)
  expect(card(closed)).toMatch(/category-summary warn">1 needs a fix</)
})
