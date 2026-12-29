import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Pads } from './pads'

let front: boolean
const any = vi.fn<() => Promise<boolean>>()
const onChange = vi.fn()
const create = () => new Pads({ any, isFront: () => front, onChange })

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  any.mockResolvedValue(true)
  front = true
})
afterEach(() => vi.useRealTimers())

it('asks once, however often the window comes to the front', async () => {
  const pads = create()
  await pads.look()
  await pads.look()
  expect(pads.connected).toBe(true)
  expect(any).toHaveBeenCalledTimes(1)
  expect(onChange).toHaveBeenCalledTimes(1)
})

it('asks once for a burst of device news', async () => {
  const pads = create()
  await pads.look()
  any.mockResolvedValue(false)
  pads.devicesChanged()
  pads.devicesChanged()
  await vi.advanceTimersByTimeAsync(1000)
  expect(any).toHaveBeenCalledTimes(2)
  expect(pads.connected).toBe(false)
})

it('waits for the window to be in front', async () => {
  const pads = create()
  front = false
  await pads.look()
  pads.devicesChanged()
  await vi.advanceTimersByTimeAsync(1000)
  expect(any).not.toHaveBeenCalled()
  front = true
  await pads.look()
  expect(pads.connected).toBe(true)
})

it('takes no answer for a controller', async () => {
  any.mockRejectedValue(new Error('No list.'))
  const pads = create()
  await pads.look()
  expect(pads.connected).toBe(true)
})
