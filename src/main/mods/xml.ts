/** Reads the plain XML that installers of mods use. Knows no files, addresses or names of its own, so a file can ask for nothing. */

export interface XmlNode {
  /** In lower case, without a prefix. */
  name: string
  attributes: Record<string, string>
  children: XmlNode[]
  text: string
}

/** The file cannot be understood. */
export class BadXml extends Error {}

const MOST_NODES = 200_000
const MOST_DEPTH = 100
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

const plain = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name] ?? whole
  const code = decimal ? Number(decimal) : parseInt(hex!, 16)
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : ''
})

/** Many of these files say one encoding and use another, so the first bytes decide. */
export function decodeXml(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return data.subarray(2).toString('utf16le')
  if (data[0] === 0xfe && data[1] === 0xff) return Buffer.from(data.subarray(2, 2 + ((data.length - 2) & ~1))).swap16().toString('utf16le')
  if (data[0] === 0x3c && data[1] === 0) return data.toString('utf16le')
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return new TextDecoder('windows-1252').decode(data)
  }
}

const localName = (name: string): string => name.slice(name.indexOf(':') + 1).toLowerCase()

export function parseXml(text: string): XmlNode {
  const top: XmlNode = { name: '', attributes: {}, children: [], text: '' }
  const open = [top]
  const part = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!([a-z]+)|<\/\s*([^\s>]+)\s*>|<([^\s/>!?<]+)((?:"[^"]*"|'[^']*'|[^"'<>])*)>|([^<]+)|(<)/gi
  let count = 0
  for (const [, data, declared, closing, opening, rest, words, stray] of text.matchAll(part)) {
    const now = open.at(-1)!
    // A declaration could define names that grow without end or point to files.
    if (declared || stray) throw new BadXml('unexpected part')
    if (data !== undefined) now.text += data
    else if (words !== undefined) now.text += plain(words)
    else if (closing) {
      if (open.length === 1 || localName(closing) !== now.name) throw new BadXml('a part is not closed')
      open.pop()
    } else if (opening) {
      if (++count > MOST_NODES || open.length > MOST_DEPTH) throw new BadXml('too large')
      const attributes = Object.fromEntries([...rest!.matchAll(/([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, name, one, other]) => [localName(name!), plain(one ?? other ?? '')]))
      const node: XmlNode = { name: localName(opening), attributes, children: [], text: '' }
      now.children.push(node)
      if (!rest!.endsWith('/')) open.push(node)
    }
  }
  if (open.length !== 1 || top.children.length !== 1) throw new BadXml('a part is not closed')
  return top.children[0]!
}

export const child = (node: XmlNode | undefined, name: string): XmlNode | undefined => node?.children.find((one) => one.name === name)
export const childrenOf = (node: XmlNode | undefined, name: string): XmlNode[] => node?.children.filter((one) => one.name === name) ?? []
