/** The page has no permission for the clipboard, but copying from a click needs none. */
export function copy(text: string): boolean {
  const write = (event: ClipboardEvent) => {
    event.clipboardData!.setData('text/plain', text)
    event.preventDefault()
    // A dialog's own handlers have no use for it.
    event.stopPropagation()
  }
  document.addEventListener('copy', write, { once: true, capture: true })
  const done = document.execCommand('copy')
  document.removeEventListener('copy', write, { capture: true })
  return done
}
