import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { moveItem } from '../../shared/overlay'
import { followDrag } from './drag'

/** Rows that go into another order by their handle, with the pointer or the arrow keys. `onDone` gets the order that the user settled on. */
export function useOrder<T extends { id: string }>(items: T[], onChange: (items: T[]) => void, onDone?: (items: T[]) => void) {
  const list = useRef<HTMLUListElement>(null)
  const [dragged, setDragged] = useState<string>()
  /** The drag goes on while the rows change under it. */
  const latest = useRef({ onChange, onDone })
  latest.current = { onChange, onDone }
  const handle = (id: string, at: number) => ({
    onPointerDown: ({ button }: PointerEvent) => {
      if (button !== 0) return
      let now = items
      setDragged(id)
      followDrag(({ clientY }) => {
        const rows = [...list.current!.children].map((row) => row.getBoundingClientRect())
        const over = rows.findIndex(({ bottom }) => clientY < bottom)
        const to = over < 0 ? rows.length - 1 : over
        if (now[to]?.id === id) return
        now = moveItem(now, id, to)
        latest.current.onChange(now)
      }, (end) => {
        setDragged(undefined)
        if (!end) latest.current.onChange(items)
        else if (now !== items) latest.current.onDone?.(now)
      })
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
      event.preventDefault()
      const to = event.key === 'ArrowUp' ? at - 1 : at + 1
      if (to < 0 || to >= items.length) return
      const next = moveItem(items, id, to)
      onChange(next)
      onDone?.(next)
    }
  })
  return { list, dragged, handle }
}
