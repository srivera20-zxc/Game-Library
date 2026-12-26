/** Valve's text format. Keys are lower-cased because Valve's own tools ignore their case. */
export interface VdfObject {
  [key: string]: string | VdfObject | undefined
}

const TOKEN = /\s+|\/\/[^\n]*|"((?:[^"\\]|\\[\s\S])*)"|([{}])|\[[^\]\n]*\]|([^\s{}"]+)/y
const ESCAPES: Record<string, string> = { n: '\n', t: '\t' }

/** Throws on text that is cut short, so a half-written file is never mistaken for a complete one. */
export function parseVdf(text: string): VdfObject {
  const root: VdfObject = Object.create(null)
  const stack: VdfObject[] = [root]
  let key: string | undefined
  let position = text.startsWith('\uFEFF') ? 1 : 0

  while (position < text.length) {
    TOKEN.lastIndex = position
    const match = TOKEN.exec(text)
    if (!match) throw new Error('The file is not valid VDF.')
    position = TOKEN.lastIndex
    const [, quoted, brace, bare] = match
    const current = stack[stack.length - 1]!

    if (brace === '{') {
      if (key === undefined) throw new Error('The file is not valid VDF.')
      const child: VdfObject = Object.create(null)
      current[key] = child
      stack.push(child)
      key = undefined
    } else if (brace === '}') {
      if (key !== undefined || stack.length === 1) throw new Error('The file is not valid VDF.')
      stack.pop()
    } else {
      const value = quoted?.replace(/\\([\s\S])/g, (_, char: string) => ESCAPES[char] ?? char) ?? bare
      if (value === undefined) continue
      if (key === undefined) key = value.toLowerCase()
      else {
        current[key] = value
        key = undefined
      }
    }
  }
  if (key !== undefined || stack.length !== 1) throw new Error('The file is cut short.')
  return root
}

export function vdfObject(value: string | VdfObject | undefined): VdfObject {
  return typeof value === 'object' ? value : {}
}

export function vdfText(value: string | VdfObject | undefined): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}
