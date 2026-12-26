/** Turns a key press into a shortcut as Electron writes it, for example `Control+Shift+F9`. */
export function shortcutFrom({ code, ctrlKey, altKey, shiftKey, metaKey }: Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey'>): string | undefined {
  const key = keyFrom(code)
  if (!key) return undefined
  return [ctrlKey && 'Control', altKey && 'Alt', shiftKey && 'Shift', metaKey && 'Super', key].filter(Boolean).join('+')
}

/** By the place on the keyboard, so that Shift does not turn 1 into an exclamation mark. */
function keyFrom(code: string): string | undefined {
  const letter = /^(?:Key([A-Z])|Digit(\d))$/.exec(code)
  if (letter) return letter[1] ?? letter[2]
  if (/^F\d{1,2}$|^(Insert|Delete|Home|End|PageUp|PageDown|Space)$/.test(code)) return code
  if (/^Numpad\d$/.test(code)) return `num${code.slice(-1)}`
  if (/^Arrow/.test(code)) return code.slice(5)
  return code === 'Backquote' ? '`' : undefined
}

export const showShortcut = (shortcut: string): string => shortcut.replace('Control', 'Ctrl').replace('Super', 'Windows').replace(/num(\d)/, 'Num $1').split('+').join(' + ')
