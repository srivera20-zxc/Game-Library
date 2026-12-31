import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { Collection, HdrState } from '../../../shared/types'
import { Sidebar } from './Sidebar'

const nothing = () => undefined
const counts = { library: 9, installed: 0, recent: 0, favourites: 0, finished: 0, gamepass: 5, hidden: 1, extras: 2 }
const PASS: Collection = { name: 'Try next', gamePass: true }
const OWN: Collection = { name: 'Backlog' }
const render = (over: Partial<ComponentProps<typeof Sidebar>>) => renderToStaticMarkup(createElement(Sidebar, {
  view: { kind: 'library' }, counts, collections: [PASS, OWN], catalogue: true, members: new Map(), statuses: [], now: 0, folds: {}, running: [], adding: false, hdr: undefined, hdrBusy: false, onHdr: nothing, onDlssManager: undefined,
  onFold: nothing, onView: nothing, onShow: nothing, onClose: nothing, onSync: nothing, onAdd: nothing, onCreate: nothing, onEdit: nothing, onRename: nothing, onDelete: nothing, ...over
}))
/** The rows below My Library and its neighbours. */
const rows = (over: Partial<ComponentProps<typeof Sidebar>>) => [...render(over).matchAll(/class="nav-label"[^>]*>([^<]*)</g)].map(([, label]) => label).slice(5)
const CLOSED = { 'side:gamepass': false, 'side:collections': false, 'side:aside': false }

it('folds all of Game Pass, the catalogue too', () => {
  expect(rows({})).toEqual(['Catalogue', 'Try next', 'Backlog'])
  expect(rows({ folds: { 'side:gamepass': false } })).toEqual(['Backlog'])
})

it('folds each section also without a collection in it', () => {
  expect(render({ collections: [] }).match(/aria-expanded="true"/g)).toHaveLength(2)
  expect(render({ collections: [] })).toContain('Group games by genre')
  expect(rows({ collections: [], folds: CLOSED })).toEqual([])
  expect(render({ collections: [], folds: CLOSED })).not.toContain('Group games by genre')
})

it('shows whether HDR is on, says what the switch alone does not show, and only the switch can be pressed', () => {
  const row = (mainDisplay: HdrState['mainDisplay'], hdrBusy = false) => /<div class="hdr-row".*?<\/div>/.exec(render({ hdr: { mainDisplay, turnedOn: false }, hdrBusy }))![0]
  expect(render({})).not.toContain('hdr-row')
  expect(row('on')).toMatch(/<span aria-live="polite"><\/span><button[^>]*role="switch"[^>]*title="HDR is on for[^"]*" aria-checked="true"/)
  expect(row('off')).toMatch(/<span aria-live="polite"><\/span><button[^>]*role="switch"[^>]*title="HDR is off for[^"]*" aria-checked="false"/)
  expect(row('waiting')).toMatch(/>Not in use<\/span><button[^>]*battery power[^"]*" aria-checked="true"/)
  expect(row('unsupported')).toMatch(/>Not supported<\/span><button[^>]*title="Your main monitor does not support HDR\." disabled=""/)
  expect(row('unavailable')).not.toContain('disabled')
  expect(row('unavailable')).toContain('>Unknown<')
  // It keeps the focus, so it is not really disabled.
  expect(row('off', true)).toMatch(/>Switching<.*aria-busy="true" aria-disabled="true"/)
  expect(row('off', true)).not.toContain('disabled=""')
})

it('still shows where the user is in a closed section', () => {
  expect(rows({ folds: CLOSED, view: { kind: 'gamepass' } })).toEqual(['Catalogue'])
  expect(rows({ folds: CLOSED, view: { kind: 'collection', name: 'Try next' } })).toEqual(['Try next'])
  expect(rows({ folds: CLOSED, view: { kind: 'collection', name: 'Backlog' } })).toEqual(['Backlog'])
  expect(rows({ folds: CLOSED, view: { kind: 'hidden' } })).toEqual(['Hidden'])
})
