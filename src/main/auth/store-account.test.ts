import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AccountStore } from '../../shared/types'
import { fakeSystem } from '../providers/testing'
import { SecretFile, type Cipher } from './secret-file'
import { askWith, parseSavedSignIn, SignedOut, StoreAccount, type Ask, type SavedCookie, type SavedSignIn, type StoreBrowser } from './store-account'
import { STORE_SITES } from './store-sites'

const flip = (data: Uint8Array): Uint8Array => data.map((byte) => byte ^ 0xa5)
const cipher = (available = true): Cipher => ({ isAvailable: async () => available, encrypt: async (text) => flip(Buffer.from(text)), decrypt: async (data) => Buffer.from(flip(data)).toString('utf8') })
const cookie = (value: string): SavedCookie => ({ name: 'session', value, domain: '.gog.com', path: '/', secure: true, httpOnly: true, hostOnly: false })
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** Answers by the start of the address, most exact first. */
function web(answers: Record<string, (url: URL, init: RequestInit) => unknown>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url, init })
    const key = Object.keys(answers).filter((start) => url.startsWith(start)).sort((a, b) => b.length - a.length)[0]
    if (!key) throw new Error(`Not expected: ${url}`)
    const answer = answers[key]!(new URL(url), init)
    return answer instanceof Response ? answer : json(answer)
  }
  return { calls, fetch, ask: askWith(fetch, fakeSystem()) as Ask }
}

async function account({ signIn = async () => ({ cookies: [cookie('one')], accountName: 'Player' }), fetch = async () => json({}), available = true, directory }: { signIn?: StoreBrowser['signIn']; fetch?: (url: string) => Promise<Response>; available?: boolean; directory?: string } = {}) {
  const folder = directory ?? (await mkdtemp(join(tmpdir(), 'game-library-auth-')))
  if (!directory) onTestFinished(() => rm(folder, { recursive: true, force: true }))
  const path = join(folder, 'sign-in-gog.bin')
  const opened: SavedCookie[][] = []
  const close = vi.fn(async () => undefined)
  const browser: StoreBrowser = { signIn, open: async (_store, cookies) => (opened.push(cookies), { fetch, cookies: async () => [cookie('two')], close }) }
  return { folder, path, opened, close, account: new StoreAccount({ site: STORE_SITES.gog, file: new SecretFile(path, cipher(available), parseSavedSignIn, 'sign-in'), browser, system: fakeSystem() }) }
}
const gogWeb = (loggedIn: () => boolean) =>
  web({ 'https://menu.gog.com/v1/account/basic': () => ({ isLoggedIn: loggedIn(), username: 'Player' }), 'https://www.gog.com/account/getFilteredProducts': () => ({ totalPages: 1, products: [{ id: 5, title: 'Game' }] }), 'https://www.gog.com/u/': () => ({}) })

describe('a sign-in at a store', () => {
  it('is kept encrypted, with the newest cookies, and used after a restart', async () => {
    const one = await account({ fetch: gogWeb(() => true).fetch })
    expect(await one.account.fetchGames()).toBeNull()
    expect(await one.account.connect()).toEqual({ ok: true })
    expect(await one.account.getStatus()).toEqual({ connection: 'connected', accountName: 'Player' })
    expect(await one.account.fetchGames()).toMatchObject([{ id: 'gog:5' }])
    expect(one.opened).toEqual([[cookie('one')]])
    expect(one.close).toHaveBeenCalledOnce()
    await one.account.close()
    expect(await readFile(one.path, 'utf8')).not.toMatch(/session|Player|two/)

    const later = await account({ directory: one.folder, fetch: gogWeb(() => true).fetch })
    await later.account.fetchGames()
    expect(later.opened).toEqual([[cookie('two')]])
  })
  it('changes nothing when the window is closed', async () => {
    const { account: one, folder } = await account({ signIn: async () => undefined })
    expect(await one.connect()).toEqual({ ok: true, note: expect.stringContaining('nothing changed') })
    expect(await one.getStatus()).toEqual({ connection: 'disconnected' })
    expect(await readdir(folder)).toEqual([])
  })
  it('does not open a page when Windows cannot encrypt', async () => {
    const signIn = vi.fn(async () => undefined)
    const { account: one } = await account({ signIn, available: false })
    expect(await one.connect()).toMatchObject({ ok: false, error: expect.stringContaining('cannot encrypt your sign-in') })
    expect(signIn).not.toHaveBeenCalled()
  })
  it('says that it has ended, and works again after that', async () => {
    let loggedIn = false
    const { account: one } = await account({ fetch: gogWeb(() => loggedIn).fetch })
    await one.connect()
    await expect(one.fetchGames()).rejects.toThrow('Sign in again')
    expect(await one.getStatus()).toEqual({ connection: 'expired', accountName: 'Player' })
    loggedIn = true
    await one.fetchGames()
    expect((await one.getStatus()).connection).toBe('connected')
  })
  it('stays when the store only fails to answer', async () => {
    const { account: one } = await account({ fetch: async () => json({}, 503) })
    await one.connect()
    await expect(one.fetchGames()).rejects.toThrow('503')
    expect((await one.getStatus()).connection).toBe('connected')
  })
  it('is deleted by Disconnect, also while the store is answering', async () => {
    let answer: ((response: Response) => void) | undefined
    const { account: one, folder } = await account({ fetch: () => new Promise((resolve) => (answer = resolve)) })
    await one.connect()
    const games = one.fetchGames()
    const failed = expect(games).rejects.toThrow('changed')
    await vi.waitFor(() => expect(answer).toBeDefined())
    expect(await one.disconnect()).toEqual({ ok: true })
    answer!(json({ isLoggedIn: true, username: 'Player' }))
    await failed
    expect(await readdir(folder)).toEqual([])
    expect(await one.getStatus()).toEqual({ connection: 'disconnected' })
  })
  it('opens one window at a time, and Disconnect ends it', async () => {
    const signIn = vi.fn((_site: unknown, signal: AbortSignal) => new Promise<SavedSignIn | undefined>((resolve) => signal.addEventListener('abort', () => resolve(undefined))))
    const { account: one } = await account({ signIn })
    const first = one.connect()
    expect(await one.connect()).toMatchObject({ ok: false, error: expect.stringContaining('already open') })
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    await one.disconnect()
    expect(await first).toMatchObject({ ok: true, note: expect.stringContaining('nothing changed') })
  })
})

describe('what the stores answer', () => {
  const games = async (store: AccountStore, ask: Ask, values?: Record<string, string>) => (await STORE_SITES[store].fetchGames(ask, { values })).games

  it('reads every page of GOG, with hours', async () => {
    const { ask } = web({
      'https://menu.gog.com/v1/account/basic': () => ({ isLoggedIn: true, username: 'a b' }),
      'https://www.gog.com/account/getFilteredProducts': (url) => ({ totalPages: 2, products: [{ id: Number(url.searchParams.get('page')), title: `Game ${url.searchParams.get('page')}`, image: '//images-1.gog-statics.com/abc' }, { id: 'x' }] }),
      'https://www.gog.com/u/a%20b/games/stats': () => ({ pages: 1, _embedded: { items: [{ game: { id: '2' }, stats: { 77: { playtime: 90, lastSession: '2026-01-02T03:04:05+00:00' } } }] } })
    })
    expect(await games('gog', ask)).toEqual([
      { id: 'gog:1', store: 'gog', storeGameId: '1', title: 'Game 1', access: 'owned', heroUrl: 'https://images-1.gog-statics.com/abc_1600.jpg' },
      { id: 'gog:2', store: 'gog', storeGameId: '2', title: 'Game 2', access: 'owned', heroUrl: 'https://images-1.gog-statics.com/abc_1600.jpg', playtimeMinutes: 90, lastPlayedAt: '2026-01-02T03:04:05.000Z' }
    ])
  })
  it('reads Battle.net after it has renewed the sign-in', async () => {
    let authenticated = true
    const { ask, calls } = web({
      'https://account.battle.net/oauth2/': () => new Response('<html>'),
      'https://account.battle.net/api/': () => (authenticated ? { authenticated } : json({ authenticated }, 401)),
      'https://account.battle.net/api/games-and-subs': () => ({ gameAccounts: [{ titleId: 5730135, localizedGameName: 'WoW1' }, { titleId: 5730135 }, { titleId: 42, localizedGameName: 'New Game' }, {}] })
    })
    expect((await games('battlenet', ask)).map(({ id, title }) => [id, title])).toEqual([['battlenet:WoW', 'World of Warcraft'], ['battlenet:42', 'New Game']])
    expect(calls[0]!.url).toContain('/oauth2/')
    authenticated = false
    await expect(games('battlenet', ask)).rejects.toBeInstanceOf(SignedOut)
    expect(await STORE_SITES.battlenet.check(ask, async () => ({}))).toBeUndefined()
  })
  it('reads EA page by page, with games only, once each', async () => {
    let token: string | undefined = 'pass'
    const item = (originOfferId: string, title: string, gameType = 'BASE_GAME') => ({ originOfferId, product: { gameSlug: 's', baseItem: { title, gameType, keyArt: null, packArt: { largestImage: { path: 'https://art.test/a.jpg' } } } } })
    const { ask, calls } = web({
      'https://accounts.ea.com/connect/auth': () => (token ? { access_token: token } : { error: 'login_required' }),
      'https://service-aggregation-layer.juno.ea.com/graphql': (_url, { body }) => {
        const { next } = JSON.parse(String(body)).variables as { next?: string }
        return { data: { me: { player: { displayName: 'Player' }, ownedGameProducts: next ? { next: null, items: [item('O.3', 'Two')] } : { next: 'p2', items: [item('O.1', 'One™'), item('O.2', 'One'), item('O.9', 'Map pack', 'EXPANSION')] } } } }
      }
    })
    expect((await games('ea', ask)).map(({ id, title, coverUrl }) => [id, title, coverUrl])).toEqual([['ea:O.1', 'One', 'https://art.test/a.jpg'], ['ea:O.3', 'Two', 'https://art.test/a.jpg']])
    expect(new Headers(calls.at(-1)!.init.headers).get('authorization')).toBe('Bearer pass')
    token = undefined
    await expect(games('ea', ask)).rejects.toBeInstanceOf(SignedOut)
  })
  it('renews the Ubisoft ticket, and falls back on "Remember me"', async () => {
    const pc = [[{ type: 'PC' }]]
    let old = true
    const { ask } = web({
      'https://public-ubiservices.ubi.com/v3/profiles/sessions': (_url, { method }) => (method === 'PUT' && old ? json({}, 401) : { ticket: `by ${method}`, sessionId: 's', nameOnPlatform: 'Player' }),
      'https://public-ubiservices.ubi.com/v1/profiles/me/uplay/graphql': () => ({ data: { viewer: { ownedGames: { nodes: [
        { name: 'Far Cry® 6', coverUrl: 'https://art.test/c.jpg', viewer: { meta: { ownedPlatformGroups: pc } } },
        { name: 'Console only', viewer: { meta: { ownedPlatformGroups: [[{ type: 'PSN' }]] } } }
      ] } } } })
    })
    const answer = await STORE_SITES.ubisoft.fetchGames(ask, { values: { ticket: 'old', rememberMe: 'r' } })
    expect(answer).toMatchObject({ accountName: 'Player', values: { ticket: 'by POST', rememberMe: 'r' }, games: [{ id: 'ubisoft:far-cry-6', title: 'Far Cry 6', coverUrl: 'https://art.test/c.jpg' }] })
    expect(answer.games).toHaveLength(1)
    await expect(games('ubisoft', ask, { ticket: 'old' })).rejects.toBeInstanceOf(SignedOut)
    old = false
    expect((await STORE_SITES.ubisoft.fetchGames(ask, { values: { ticket: 't' } })).values).toEqual({ ticket: 'by PUT' })
  })
  it('takes only what it needs from the page of Ubisoft', async () => {
    const check = (page: Record<string, string>) => STORE_SITES.ubisoft.check(async () => ({}), async () => page)
    expect(await check({ PRODloginData: '{"ticket":"t","sessionId":"s","userId":"u"}', PRODrememberMe: '{"rememberMeTicket":"r"}', PRODlastProfile: '{"nameOnPlatform":"Player"}' })).toEqual({ accountName: 'Player', values: { ticket: 't', rememberMe: 'r' } })
    expect(await check({ PRODloginData: 'null' })).toBeUndefined()
  })
  it('never takes an answer without a list for an empty library', async () => {
    const { ask } = web({ 'https://': (url) => (url.hostname === 'accounts.ea.com' ? { access_token: 'a' } : { isLoggedIn: true, authenticated: true, ticket: 't', sessionId: 's' }) })
    for (const store of ['gog', 'ubisoft', 'ea', 'battlenet'] as const) await expect(games(store, ask, { ticket: 't' })).rejects.toThrow('returned no game list')
  })
})
