import type { TextBlock } from '../../shared/nexus'

/** Turns what authors write, with BBCode and HTML, into plain words. The page shows them as text, so nothing in them can do anything. */

const MOST = 60_000
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '…', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', bull: '•', copy: '©', reg: '®', trade: '™' }

export const unescape = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name.toLowerCase()] ?? whole
  const code = decimal ? Number(decimal) : parseInt(hex!, 16)
  return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code < 0xe000) ? String.fromCodePoint(code) : ' '
})

/** Letters that change the direction of a line or cannot be seen. */
const HIDDEN = /[\x00-\x08\x0b-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g
export const line = (text: unknown, most = 300): string => (typeof text === 'string' ? unescape(text.replace(/<[^>]*>/g, ' ')).replace(HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, most) : '')

const T = '\u0001'
const I = '\u0002'
const END = '\u0003'

export function toBlocks(raw: unknown): TextBlock[] {
  if (typeof raw !== 'string') return []
  const marked = raw.slice(0, MOST * 3)
    .replace(HIDDEN, '')
    .replace(/<(script|style|iframe)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    // Pictures and videos are only addresses here.
    .replace(/\[(img|youtube|video|media)[^\]]*\][\s\S]*?\[\/\1\]/gi, '')
    .replace(/\[url\s*\]([\s\S]*?)\[\/url\]/gi, '$1')
    .replace(/\[(?:heading|h[1-6])[^\]]*\]([\s\S]*?)\[\/(?:heading|h[1-6])\]/gi, `${END}${T}$1${END}`)
    .replace(/\[size=["']?([5-7])["']?\]([\s\S]{1,120}?)\[\/size\]/gi, `${END}${T}$2${END}`)
    .replace(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/gi, `${END}${T}$1${END}`)
    .replace(/\[\*\]|<li[^>]*>/gi, `${END}${I}`)
    .replace(/\[\/\*\]|<\/li>|\[\/?(?:list|quote|spoiler|center|left|right|code|table|tr)[^\]]*\]|<\/?(?:p|div|ul|ol|blockquote|table|tr)\b[^>]*>|\[line\]|<hr[^>]*>/gi, END)
    .replace(/<br\s*\/?>\s*\n?|\r\n?/gi, '\n')
    .replace(/\[\/?[a-z]+\d?(?:=[^\]\n]*)?\]/gi, '')
    .replace(/<\/?[a-z][^>]*>/gi, '')
  const blocks: TextBlock[] = []
  let room = MOST
  for (const part of marked.split(new RegExp(`${END}|\\n\\s*\\n`))) {
    const kind = part.startsWith(T) ? 'title' : part.startsWith(I) ? 'item' : 'text'
    const text = unescape(part.replaceAll(T, '').replaceAll(I, '')).replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').trim().slice(0, room)
    if (!text) continue
    room -= text.length
    blocks.push({ kind, text })
    if (room <= 0) break
  }
  return blocks
}

/** Pictures come only from the site's own places. */
const PICTURES = /^https:\/\/(?:staticdelivery|images|media)\.nexusmods\.com\//
export const isPicture = (value: unknown): value is string => typeof value === 'string' && value.length < 1000 && PICTURES.test(value) && URL.canParse(value)
