import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { app, protocol, session } from 'electron'
import { TRAILER_HOST } from '../shared/trailers'

/** The built interface is served from its own scheme, which gives it a real origin and response headers. */
const SCHEME = 'app'
const ROOT = join(__dirname, '../renderer')

/** Set by electron-vite. Ignored in the installed app, where it could point the window at any site. */
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
export const isDev = devUrl !== undefined
export const PAGE_URL = devUrl ?? `${SCHEME}://library/index.html`
export const OVERLAY_URL = new URL('overlay.html', PAGE_URL).href

export function isAppUrl(url: string): boolean {
  const parsed = URL.parse(url)
  const page = new URL(PAGE_URL)
  // URL.origin is "null" for custom schemes, so compare the parts.
  return parsed !== null && parsed.protocol === page.protocol && parsed.host === page.host
}

function contentSecurityPolicy(): string {
  // The dev server injects inline scripts and styles and reloads over a websocket.
  const inline = isDev ? " 'unsafe-inline'" : ''
  const socket = devUrl ? ` ws://${new URL(devUrl).host}` : ''
  return [
    "default-src 'none'",
    `script-src 'self'${inline}`,
    `style-src 'self'${inline}`,
    "img-src 'self' https: data:",
    `media-src ${TRAILER_HOST}`,
    "font-src 'self'",
    `connect-src 'self'${socket}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ')
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
}

/** Must run before the app is ready. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
  ])
}

/** `dress` gets the page before it is sent. The dev server sends its own, which the interface then changes. */
export function servePage(dress: (html: string) => string): void {
  const policy = contentSecurityPolicy()
  if (devUrl) {
    const pattern = `${new URL(devUrl).origin}/*`
    session.defaultSession.webRequest.onHeadersReceived({ urls: [pattern] }, (details, respond) => {
      respond({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] } })
    })
    return
  }
  protocol.handle(SCHEME, async (request) => {
    const missing = (): Response => new Response('Not found', { status: 404 })
    if (!isAppUrl(request.url)) return missing()
    try {
      const path = resolve(ROOT, `.${decodeURIComponent(new URL(request.url).pathname)}`)
      const type = MIME[extname(path)]
      if (!path.startsWith(ROOT + sep) || !type) return missing()
      return new Response(type === MIME['.html'] ? dress(await readFile(path, 'utf8')) : await readFile(path), {
        headers: { 'Content-Type': type, 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff' }
      })
    } catch {
      return missing()
    }
  })
}
