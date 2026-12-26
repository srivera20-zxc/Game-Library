import { expect, it } from 'vitest'
import { record, redo, undo, type History } from './history'

const start: History<number> = { past: [], now: 1, future: [] }

it('goes back and forward again', () => {
  const two = record(record(start, 2, 1), 3, 2)
  const back = undo(undo(two)!)!
  expect(back.now).toBe(1)
  expect(undo(back)).toBeUndefined()
  expect(redo(redo(back)!)!.now).toBe(3)
  expect(redo(two)).toBeUndefined()
})

it('makes one step of everything from one press', () => {
  const dragged = record(record(record(start, 2, 1), 3, 1), 4, 1)
  expect(undo(dragged)!.now).toBe(1)
  expect(record(dragged, 1, 1)).toEqual(start)
})

it('ignores a change to the same value, and forgets what was undone after a new change', () => {
  expect(record(start, 1, 1)).toBe(start)
  const back = undo(record(start, 2, 1))!
  expect(record(back, 1, 2).future).toEqual([2])
  expect(record(back, 5, 1)).toEqual({ past: [1], now: 5, future: [], gesture: 1 })
})
