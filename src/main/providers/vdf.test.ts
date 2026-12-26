import { expect, test } from 'vitest'
import { parseVdf } from './vdf'

test('reads nested objects, escapes, comments and non-English names', () => {
  const text = String.raw`// written by Steam
"Root"
{
  "Path"  "D:\\Games\\new\\\"quoted\""
  "name" "Sagafjäll™ — Två" // trailing
  Bare value
  "empty" ""
  "Child" { "Deep" { "x" "1" } }
}`
  expect(JSON.parse(JSON.stringify(parseVdf(text)))).toEqual({
    root: {
      path: 'D:\\Games\\new\\"quoted"',
      name: 'Sagafjäll™ — Två',
      bare: 'value',
      empty: '',
      child: { deep: { x: '1' } }
    }
  })
})

test.each(['"a" { "b" "1"', '"a"', '"a" "unclosed', '}', '{ }', '"a" { "b" }'])('rejects broken text: %s', (text) => {
  expect(() => parseVdf(text)).toThrow()
})
