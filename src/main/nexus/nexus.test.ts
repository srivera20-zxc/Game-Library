import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { NO_FILTERS, type NexusMod, type NexusQuery } from '../../shared/nexus'
import type { Game } from '../../shared/types'
import type { NexusKey } from './key'
import { SecretFile, type Cipher } from '../auth/secret-file'
import { describeError } from '../errors'
import { makeFiles } from '../providers/testing'
import { addressesIn, download } from './download'
import { parseNexusKey } from './key'
import { NxmLinks, programName, type LinkRegistry } from './links'
import { guesses, matchGame } from './match'
import { Nexus, type NexusOptions } from './nexus'
import { nxmIn, parseNxm } from './nxm'
import { newerFile, readFiles, readMod } from './read'
import { NO_NEXUS, parseSavedNexus, type SavedNexus } from './saved'
import { askFor, plainWords, sift } from './search'
import { toBlocks } from './text'

const ask = (more: Partial<NexusQuery> = {}): NexusQuery => ({ ...NO_FILTERS, from: 'all', sort: 'likes', page: 0, ...more })
const KEY = 'made-up-key-0123456789abcdef-0123456789'
const GAME = { id: 7, name: 'Boat Game', domainName: 'boatgame', modCount: 12 }
const CONTENT = 'the archive'
const MD5 = createHash('md5').update(CONTENT).digest('hex')
const CDN = 'https://cdn.nexus-cdn.com/7/5/file.zip?md5=x&expires=1'

/** Turns the text around, so that a saved key is not there to read. */
const cipher: Cipher = { isAvailable: async () => true, encrypt: async (text) => Buffer.from(text).reverse(), decrypt: async (data) => Buffer.from(data).reverse().toString() }
const fileOf = (more: object = {}) => ({ fileId: 50, name: 'Main', version: '1.0', category: 'MAIN', groupId: 1, date: 1_700_000_000, sizeInBytes: String(CONTENT.length), uri: 'Sails-5-1-0-1700000000.zip', description: '', changelogText: [], ...more })

async function setUp({ premium = false, account = 200 }: { premium?: boolean; account?: number } = {}, more: Partial<NexusOptions> = {}) {
  const root = await makeFiles({ x: '' })
  const calls: { url: string; init: RequestInit }[] = []
  const world = {
    saved: NO_NEXUS() as SavedNexus, account, premium, link: 200, content: CONTENT, opened: [] as string[], limits: {} as Record<string, string>, refusal: undefined as string | undefined, playing: false,
    files: [fileOf()] as object[], hash: [{ modFileId: 50, gameId: 7, modFile: { modId: 5 } }] as object[], games: [GAME] as object[], mod: {} as object, addresses: [{ URI: CDN }] as object[], collections: {} as object, revision: {} as object, facets: undefined as object | undefined,
    own: [] as { id: string; name: string; file: string; md5?: string; nexus?: { domain: string; modId: number; fileId: number; version: string; at: number }; skip?: number; quiet?: true }[], picked: [] as unknown[][], learned: undefined as Map<string, unknown> | undefined
  }
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: world.limits })
  const fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input)
    calls.push({ url, init })
    if (url.endsWith('/v2/graphql')) {
      const { query } = JSON.parse(init.body as string) as { query: string }
      const page = { modId: 5, name: 'Sails', author: 'A', summary: '', version: '1.0', status: 'published', updatedAt: '2026-01-01T00:00:00Z', ...world.mod }
      if (query.includes('collectionRevision')) return reply({ data: { collectionRevision: world.revision } })
      if (query.includes('fileHash')) return reply({ data: { fileHash: world.hash } })
      if (query.includes('modFiles')) return reply({ data: { modFiles: world.files } })
      if (query.includes('games(')) return reply({ data: { games: { nodes: world.games } } })
      if (query.includes('game(')) return reply({ data: { game: world.games[0] } })
      if (query.includes('legacyModsByDomain')) return reply({ data: { legacyModsByDomain: { nodes: [page] } } })
      if (query.includes('collectionsV2')) return reply({ data: { collectionsV2: world.collections } })
      if (query.includes('mods(')) return reply({ data: { mods: { totalCount: 1, nodes: [page], facetsData: world.facets } } })
      return reply({ data: { mod: page } })
    }
    if (url.endsWith('/users/validate.json')) return reply({ user_id: 1, key: KEY, name: 'Somebody', email: 'somebody@example.com', is_premium: world.premium }, world.account)
    if (url.includes('/download_link.json')) return reply(world.addresses, world.link === 200 && !world.premium && !url.includes('key=') ? 403 : world.link)
    if (url.startsWith('https://cdn.')) return new Response(world.content)
    return reply({})
  }
  const secret = join(root, 'sign-in-nexus.bin')
  const file = new SecretFile<NexusKey>(secret, cipher, parseNexusKey, 'Nexus Mods key')
  const registry = { own: async () => '"C:\\App\\Game Library.exe" "%1"', shared: async () => undefined, chosen: async () => undefined, before: async () => '', take: async () => undefined, give: async () => undefined } satisfies LinkRegistry
  const nexus = await Nexus.open({
    system: { fetch: fetch as never, sleep: async () => undefined }, version: '1.2.3', online: () => true, now: () => 1_800_000_000_000, file,
    saved: { load: async () => world.saved, save: async (saved) => void (world.saved = parseSavedNexus(JSON.parse(JSON.stringify(saved)))!) },
    folder: join(root, 'downloads'), games: () => [{ id: 'gog:1', title: 'Boat Game', installed: true }] as Game[],
    mods: { modsOf: () => world.own, refusal: async () => world.refusal, pickFile: async (...args) => { world.picked.push(args); return { ok: true } }, link: async (_game, id, source) => { world.own = world.own.map((one) => (one.id === id ? { ...one, ...(source && { nexus: source }) } : one)); return { ok: true } }, learn: async (_game, known) => void (world.learned = known) },
    links: new NxmLinks(registry, 'C:\\App\\Game Library.exe'),
    chooseArchive: async () => undefined, gameOpen: async () => world.playing, openUri: async (address) => void world.opened.push(address), onChange: () => undefined, ...more
  })
  const settled = () => vi.waitFor(() => { if (nexus.state.downloads.some(({ step }) => step === 'link' || step === 'loading' || step === 'checking')) throw new Error('busy') })
  return { root, secret, world, calls, nexus, settled }
}
const NXM = 'nxm://boatgame/mods/5/files/50?key=proof_1&expires=1900000000&user_id=1'

it('checks a key before it saves it, and keeps nothing about the user', async () => {
  const { nexus, world, secret } = await setUp({ account: 401 })
  expect(await nexus.setKey(KEY)).toEqual({ ok: false, error: 'Nexus Mods did not accept this key. Check it and try again.' })
  expect(existsSync(secret)).toBe(false)
  world.account = 200
  expect(await nexus.setKey(KEY)).toEqual({ ok: true })
  expect(nexus.state.account).toBe('free')
  const raw = await readFile(secret)
  expect(raw.toString()).not.toContain(KEY)
  expect(Buffer.from(raw).reverse().toString()).not.toMatch(/Somebody|example/)
  expect(JSON.stringify([nexus.state, world.saved])).not.toMatch(/Somebody|example|made-up/)
  expect(await nexus.removeKey()).toEqual({ ok: true })
  expect(existsSync(secret)).toBe(false)
  expect(nexus.state.account).toBe('none')
})

it('sends the key only to Nexus Mods, in a header, and only where it is needed', async () => {
  const { nexus, calls, settled } = await setUp({ premium: true })
  await nexus.setKey(KEY)
  await nexus.findMods('gog:1', ask({ sort: 'trending' }))
  await nexus.findMods('gog:1', ask({ sort: 'likes', search: 'x' }))
  await nexus.details('gog:1', 5)
  expect(await nexus.download('gog:1', 5, 50)).toEqual({ ok: true })
  await settled()
  expect(calls.some(({ url }) => url === CDN)).toBe(true)
  for (const { url, init } of calls) {
    expect(url).not.toContain(KEY)
    expect(String(init.body)).not.toContain(KEY)
    const has = JSON.stringify(init.headers).includes(KEY)
    expect(has, url).toBe(url.startsWith('https://api.nexusmods.com/v1/'))
    if (has) expect(init).toMatchObject({ redirect: 'error', headers: { 'Application-Name': 'Game Library', 'Application-Version': '1.2.3' } })
  }
})

it('never puts the key into an error', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const { nexus, calls } = await setUp({}, { system: { fetch: async (_url, init) => { throw new Error(`failed with ${JSON.stringify(init)}`) }, sleep: async () => undefined } })
  const result = await nexus.setKey(KEY)
  expect(result).toEqual({ ok: false, error: 'Nexus Mods did not answer. Try again later.' })
  expect(JSON.stringify(log.mock.calls)).not.toContain(KEY)
  expect(describeError(new Error(`apikey: ${KEY}`))).not.toContain(KEY)
  expect(calls).toEqual([])
  log.mockRestore()
})

it('turns to expired when Nexus Mods turns the key down later', async () => {
  const { nexus, world } = await setUp()
  await nexus.setKey(KEY)
  world.account = 401
  expect(await nexus.findMods('gog:1', ask({ sort: 'trending' }))).toEqual({ ok: true, at: 1_800_000_000_000, data: { mods: [] } })
  const again = await Nexus.open({ ...(nexus as unknown as { options: NexusOptions }).options })
  expect(await again.findMods('gog:1', ask({ sort: 'trending' }))).toMatchObject({ ok: false, error: expect.stringContaining('does not accept your key any more') })
  expect(again.state.account).toBe('expired')
})

it('loads a file for members with Premium, checks it, and hands it over with where it came from', async () => {
  const { nexus, world, settled, root } = await setUp({ premium: true })
  await nexus.setKey(KEY)
  await nexus.download('gog:1', 5, 50)
  await settled()
  const [one] = nexus.state.downloads
  expect(one).toMatchObject({ step: 'ready', verified: true, done: CONTENT.length })
  expect(await nexus.pick(one!.id, false)).toEqual({ ok: true })
  const [gameId, path, origin] = world.picked[0]!
  expect(gameId).toBe('gog:1')
  expect(await readFile(path as string, 'utf8')).toBe(CONTENT)
  expect(origin).toMatchObject({ name: 'Sails', nexus: { domain: 'boatgame', modId: 5, fileId: 50, version: '1.0' } })
  world.own = [{ id: '1'.repeat(12), name: 'Sails', file: 'x', nexus: (origin as { nexus: never }).nexus }]
  await nexus.added()
  expect(nexus.state.downloads).toEqual([])
  expect(await readdir(join(root, 'downloads'))).toEqual([])
})

it('opens the page for free members, and goes on only with the link from there', async () => {
  const { nexus, world, calls, settled } = await setUp()
  await nexus.setKey(KEY)
  await nexus.download('gog:1', 5, 50)
  expect(world.opened).toEqual(['https://www.nexusmods.com/boatgame/mods/5?tab=files&file_id=50&nmm=1'])
  expect(nexus.state.downloads).toMatchObject([{ step: 'site' }])
  expect(calls.some(({ url }) => url.includes('download_link'))).toBe(false)
  await nexus.receive(NXM)
  await settled()
  expect(calls.find(({ url }) => url.includes('download_link'))!.url).toMatch(/files\/50\/download_link\.json\?key=proof_1&expires=1900000000$/)
  expect(nexus.state.downloads).toMatchObject([{ step: 'ready' }])
})

it('works without a key, by choosing the file from the browser, and only the right one', async () => {
  const { nexus, world, root } = await setUp({}, { chooseArchive: async () => join(root_, 'mine.zip') })
  const root_ = root
  await nexus.download('gog:1', 5, 50)
  expect(world.opened).toEqual(['https://www.nexusmods.com/boatgame/mods/5?tab=files&file_id=50'])
  const { id } = nexus.state.downloads[0]!
  await writeFile(join(root, 'mine.zip'), 'another size')
  expect(await nexus.pick(id, true)).toMatchObject({ ok: false, error: expect.stringContaining('not the file') })
  await writeFile(join(root, 'mine.zip'), CONTENT)
  expect(await nexus.pick(id, true)).toEqual({ ok: true })
  expect(world.picked).toHaveLength(1)
})

it('asks before it takes a link that nobody asked for, and loads nothing until then', async () => {
  const { nexus, calls, settled } = await setUp()
  await nexus.setKey(KEY)
  await nexus.receive(NXM)
  expect(nexus.state).toMatchObject({ downloads: [], offer: { mod: 'Sails', gameIds: ['gog:1'] } })
  expect(calls.some(({ url }) => url.includes('download_link'))).toBe(false)
  await nexus.change({ do: 'offer', id: nexus.state.offer!.id })
  expect(nexus.state).not.toHaveProperty('offer')
  await nexus.receive(NXM)
  await nexus.change({ do: 'offer', id: nexus.state.offer!.id, gameId: 'gog:1' })
  await settled()
  expect(nexus.state.downloads).toMatchObject([{ step: 'ready' }])
  await nexus.receive('nxm://boatgame/mods/5/files/50?key=proof_1&expires=1700000000')
  expect(nexus.state.note).toMatch(/too old/)
})

it('loads nothing for a game with an anti-cheat, or while a game is open', async () => {
  const { nexus, world, calls } = await setUp({ premium: true })
  await nexus.setKey(KEY)
  world.refusal = 'This game has Easy Anti-Cheat.'
  expect(await nexus.download('gog:1', 5, 50)).toEqual({ ok: false, error: world.refusal })
  await nexus.receive(NXM)
  expect(await nexus.change({ do: 'offer', id: nexus.state.offer!.id, gameId: 'gog:1' })).toEqual({ ok: false, error: world.refusal })
  world.refusal = undefined
  world.playing = true
  expect(await nexus.download('gog:1', 5, 50)).toMatchObject({ ok: false, error: expect.stringContaining('game is open') })
  expect(nexus.state.downloads).toEqual([])
  expect(calls.some(({ url }) => url.includes('download_link'))).toBe(false)
})

it('hides mods for adults, also when somebody knows their number', async () => {
  const { nexus, world, calls } = await setUp()
  world.mod = { adultContent: true }
  expect(await nexus.findMods('gog:1', ask({ sort: 'likes' }))).toMatchObject({ ok: true, data: { mods: [] } })
  expect(JSON.parse(calls.at(-1)!.init.body as string).variables.filter.adultContent).toEqual([{ value: false, op: 'EQUALS' }])
  expect(await nexus.details('gog:1', 5)).toMatchObject({ ok: false, error: expect.stringContaining('adults only') })
  await nexus.change({ do: 'adult', on: true })
  expect(await nexus.details('gog:1', 5)).toMatchObject({ ok: true, data: { adult: true } })
})

it('says in words when the requests are used up, and then stops asking', async () => {
  const { nexus, world, calls } = await setUp()
  await nexus.setKey(KEY)
  await nexus.findMods('gog:1', ask({ sort: 'trending' }))
  world.limits = { 'x-rl-hourly-remaining': '0', 'x-rl-hourly-reset': '2027-01-15T09:00:00Z', 'x-rl-daily-remaining': '0', 'x-rl-daily-reset': '2027-01-16 00:00:00 +0000' }
  world.link = 429
  world.premium = true
  await nexus.setKey(KEY)
  await nexus.download('gog:1', 5, 50)
  await vi.waitFor(() => expect(nexus.state.downloads[0]!.step).toBe('failed'))
  expect(nexus.state.downloads[0]!.error).toMatch(/used up for now/)
  expect(nexus.state.limits).toEqual({ hour: { left: 0, resetAt: '2027-01-15T09:00:00.000Z' }, day: { left: 0, resetAt: '2027-01-16T00:00:00.000Z' } })
  const before = calls.length
  await nexus.again(nexus.state.downloads[0]!.id)
  await vi.waitFor(() => expect(nexus.state.downloads[0]!.step).toBe('failed'))
  expect(calls).toHaveLength(before)
})

it('finds a newer version of the same file, and forgets it after the update', async () => {
  const { nexus, world } = await setUp()
  const id = '1'.repeat(12)
  world.files = [fileOf({ fileId: 50, category: 'OLD_VERSION' }), fileOf({ fileId: 60, version: '1.1', date: 1_710_000_000, changelogText: ['Faster'] }), fileOf({ fileId: 70, version: '9', date: 1_720_000_000, groupId: 2 })]
  world.own = [{ id, name: 'Sails', file: 'x', nexus: { domain: 'boatgame', modId: 5, fileId: 50, version: '1.0', at: 1 } }]
  expect(await nexus.checkUpdates('gog:1', true)).toMatchObject({ ok: true, note: '1 mod has a newer version.' })
  expect(nexus.state.updates[id]).toMatchObject({ fileId: 60, version: '1.1', changes: ['Faster'] })
  world.own = [{ ...world.own[0]!, nexus: { ...world.own[0]!.nexus!, fileId: 60 } }]
  expect(nexus.state.updates).toEqual({})
})

it('finds the page of a mod by its checksum, then by the number in its name', async () => {
  const { nexus, world } = await setUp()
  world.own = [{ id: '1'.repeat(12), name: 'Sails', file: 'whatever.zip', md5: MD5 }, { id: '2'.repeat(12), name: 'Sails', file: 'Sails-5-1-0-1700000000.zip' }]
  expect(await nexus.origins('gog:1', '1'.repeat(12))).toMatchObject({ ok: true, data: [{ modId: 5, fileId: 50, sure: true }] })
  world.hash = []
  expect(await nexus.origins('gog:1', '2'.repeat(12))).toMatchObject({ ok: true, data: [{ modId: 5, fileId: 50, sure: true }] })
})

it('does not take a file as an update when only an old one was uploaded again', () => {
  const files = readFiles([fileOf(), fileOf({ fileId: 60, category: 'OLD_VERSION', date: 1_710_000_000 }), fileOf({ fileId: 61, category: 'REMOVED', date: 1_710_000_000 })])
  expect(newerFile(files, 50)).toBeUndefined()
  expect(newerFile(files, 999)).toBeUndefined()
})

it('reads only links that fit exactly', () => {
  expect(parseNxm(NXM)).toEqual({ domain: 'boatgame', modId: 5, fileId: 50, key: 'proof_1', expires: 1_900_000_000 })
  expect(parseNxm('nxm://BoatGame/mods/5/files/50')).toEqual({ domain: 'boatgame', modId: 5, fileId: 50 })
  const bad = ['', 'nxm:', 'https://boatgame/mods/5/files/50', 'nxm://boatgame/collections/x/revisions/1', 'nxm://oauth/callback?code=1', 'nxm://boatgame/mods/5/files/50/../../../users', 'nxm://boatgame/mods/-5/files/50', 'nxm://boatgame/mods/5e3/files/50', 'nxm://a:b@boatgame/mods/5/files/50', 'nxm://boatgame:80/mods/5/files/50',
    'nxm://boat.game/mods/5/files/50', 'nxm://boatgame/mods/5/files/50?key=x', 'nxm://boatgame/mods/5/files/50?key=a%26b%3Dc&expires=1900000000', 'nxm://boatgame/mods/5/files/50?key=abcd&expires=1e9', 'nxm://boatgame/mods/5/files/50" --flag', `nxm://boatgame/mods/5/files/50?key=${'a'.repeat(2000)}&expires=1900000000`]
  for (const link of bad) expect(parseNxm(link), link).toBeUndefined()
  expect(parseNxm({})).toBeUndefined()
  expect(nxmIn(['app.exe', '--flag', NXM])).toBe(NXM)
})

it('loads only from secure places that the answer names', async () => {
  expect(addressesIn([{ URI: CDN }, { URI: 'http://cdn.nexus-cdn.com/x' }, { URI: 'https://127.0.0.1/x' }, { URI: 'https://localhost/x' }, { URI: 'https://router.local/x' }, { URI: 'https://a@b.com/x' }, { URI: 'https://b.com:8443/x' }, {}, null]).map(String)).toEqual([CDN])
  const root = await makeFiles({ x: '' })
  const to = join(root, 'd/file.zip')
  const load = (reply: (url: string) => Response, bytes?: number, signal = new AbortController().signal) => download({ fetch: (async (url: string) => reply(url)) as never, userAgent: 'x', urls: [new URL(CDN)], to, signal, onProgress: () => undefined, ...(bytes && { bytes }) })
  const asked: string[] = []
  await expect(load((url) => { asked.push(url); return new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }) })).rejects.toThrow(/another site/)
  expect(asked).toEqual([CDN])
  await expect(load(() => new Response('too long for it'), 3)).rejects.toThrow(/larger than/)
  await expect(load(() => new Response('ab'), 3)).rejects.toThrow(/not complete/)
  await expect(load(() => new Response('abc', { headers: { 'content-length': '9' } }), 3)).rejects.toThrow(/not as large/)
  await expect(load(() => new Response('gone', { status: 410 }))).rejects.toThrow(/no longer good/)
  await expect(load(() => new Response('x'), 200 * 1024 ** 3)).rejects.toThrow(/larger than any mod/)
  const stop = new AbortController()
  await expect(load(() => { stop.abort(); return new Response('abc') }, 3, stop.signal)).rejects.toThrow()
  expect(existsSync(to)).toBe(false)
  expect(await load(() => new Response(CONTENT), CONTENT.length)).toEqual({ bytes: CONTENT.length, md5: MD5 })
})

it('takes the links only while the user wants that, and gives them back', async () => {
  const app = 'C:\\App\\Game Library.exe'
  const own = `"${app}" "%1"`
  const vortex = '"C:\\Program Files\\Vortex\\Vortex.exe" "-d" "%1"'
  const world = { own: vortex as string | undefined, before: undefined as string | undefined }
  const registry: LinkRegistry = {
    own: async () => world.own, shared: async () => undefined, chosen: async () => undefined, before: async () => world.before,
    take: async (command, before) => { world.own = command; world.before = before },
    give: async (before) => { world.own = before || undefined; world.before = undefined }
  }
  const links = new NxmLinks(registry, app)
  await links.look()
  expect(links.state).toEqual({ on: false, owner: 'Vortex' })
  expect(world.own).toBe(vortex)
  await links.set(true)
  expect(world).toEqual({ own, before: vortex })
  expect(links.state).toEqual({ on: true, owner: 'Vortex' })
  // Moved to another folder, it still knows who was there before.
  const moved = new NxmLinks(registry, 'D:\\New\\Game Library.exe')
  await moved.set(true)
  expect(world.before).toBe(vortex)
  await moved.set(false)
  expect(world).toEqual({ own: vortex, before: undefined })
  await links.set(true)
  world.own = '"C:\\MO2\\nxmhandler.exe" "%1"'
  await links.set(false)
  expect(links.state).toEqual({ on: false, owner: 'Mod Organizer' })
  world.own = undefined
  world.before = undefined
  await links.set(true)
  await links.set(false)
  expect(world.own).toBeUndefined()
  expect(programName('C:\\x\\other.exe %1')).toBe('other')
})

it('finds the game for a title, and is not sure when it cannot be', () => {
  const game = (name: string) => ({ id: name.length, domain: 'x', name, mods: 1 })
  expect(guesses('The Elder Scrolls V: Skyrim Special Edition')).toContain('Skyrim Special Edition')
  expect(matchGame('The Elder Scrolls V: Skyrim Special Edition', [game('Skyrim'), game('Skyrim Special Edition')]).game?.name).toBe('Skyrim Special Edition')
  expect(matchGame('Fallout 4: Game of the Year Edition', [game('Fallout 4 London'), game('Fallout 4')]).game?.name).toBe('Fallout 4')
  expect(matchGame('Boat Game 3', [game('Boat Game 2')])).toMatchObject({ others: [{ name: 'Boat Game 2' }] })
  expect(matchGame('Boat Game 3', [game('Boat Game 2')]).game).toBeUndefined()
})

it('makes plain words of what authors write', () => {
  const blocks = toBlocks('[b]Hello[/b]<br />\n[img]https://x.example/a.png[/img][size=6]Install[/size][list][*]One &amp; two[*][url=javascript:alert(1)]Three[/url][/list]<script>alert(1)</script><img src=x onerror=alert(1)>\u202eend')
  expect(blocks).toEqual([{ kind: 'text', text: 'Hello' }, { kind: 'title', text: 'Install' }, { kind: 'item', text: 'One & two' }, { kind: 'item', text: 'Three' }, { kind: 'text', text: 'end' }])
  expect(readMod({ modId: 1, name: '<b>A</b>', pictureUrl: 'https://evil.example/x.png', thumbnailUrl: 'javascript:x' })).not.toHaveProperty('pictureUrl')
})

it('forgets saved answers that are damaged', () => {
  expect(parseSavedNexus([])).toBeUndefined()
  expect(parseSavedNexus({ adult: 1, games: { a: { id: 1, domain: '../x', name: 'x' }, b: { id: 1, domain: 'x', name: 'X' } }, checked: { c: {} } })).toEqual({ ...NO_NEXUS(), games: { b: { id: 1, domain: 'x', name: 'X', mods: 0 } } })
})

const around = { gameId: 7, adult: false, now: 1_800_000_000_000, mine: [5, 6] }
it('asks the site for all chosen filters at once', () => {
  const { filter, postFilter, sort } = askFor(ask({
    search: 'boat: (sails) "x"', author: 'Ann', categories: ['Sails', 'Maps'], tags: ['Fair'], noTags: ['Cheats'], languages: ['English', 'German'], period: { of: 'added', days: 7 }, size: { min: 1, max: 100 },
    downloads: 1000, likes: 100, direct: true, hideMine: true, sort: 'name', turned: true
  }), around)
  expect(filter).toEqual({
    op: 'AND', gameId: [{ value: '7', op: 'EQUALS' }], status: [{ value: 'published', op: 'EQUALS' }], adultContent: [{ value: false, op: 'EQUALS' }], name: [{ value: 'boat sails x', op: 'WILDCARD' }],
    createdAt: [{ value: String(1_800_000_000 - 7 * 86_400), op: 'GTE' }], fileSize: [{ value: 1024, op: 'GTE' }], downloads: [{ value: 1000, op: 'GTE' }], endorsements: [{ value: 100, op: 'GTE' }],
    directDownloadEnabled: [{ value: true, op: 'EQUALS' }], modId: [{ value: '5', op: 'NOT_EQUALS' }, { value: '6', op: 'NOT_EQUALS' }],
    filter: [
      { op: 'OR', author: [{ value: 'Ann', op: 'WILDCARD' }], uploader: [{ value: 'Ann', op: 'WILDCARD' }] },
      { op: 'AND', tag: [{ value: 'Fair', op: 'EQUALS' }, { value: 'Cheats', op: 'NOT_EQUALS' }] },
      { op: 'OR', languageName: [{ value: 'English', op: 'EQUALS' }, { value: 'German', op: 'EQUALS' }] },
      { op: 'AND', fileSize: [{ value: 102_400, op: 'LTE' }] }
    ]
  })
  expect(postFilter).toEqual({ op: 'OR', categoryName: [{ value: 'Sails', op: 'EQUALS' }, { value: 'Maps', op: 'EQUALS' }] })
  expect(sort).toEqual([{ name: { direction: 'DESC' } }])
  expect(askFor(ask({ sort: 'random', seed: 9 }), around).sort).toEqual([{ random: { seed: 9 } }])
  expect(askFor(ask({ sort: 'relevance' }), around).sort).toEqual([{ endorsements: { direction: 'DESC' } }])
  expect(askFor(ask(), { ...around, adult: true })).toEqual({ filter: { op: 'AND', gameId: [{ value: '7', op: 'EQUALS' }], status: [{ value: 'published', op: 'EQUALS' }] }, sort: [{ endorsements: { direction: 'DESC' } }] })
  expect(plainWords(' --x [SMAPI] Pam\x27s: "a-b" ')).toBe("x SMAPI Pam's a-b")
})

it('filters saved mods in the same way', () => {
  const card = (modId: number, more: Partial<NexusMod> = {}): NexusMod => ({ modId, name: `Mod ${modId}`, author: 'Ann', summary: '', version: '1', downloads: modId * 100, endorsements: modId, updatedAt: '2026-12-01T00:00:00.000Z', ...more })
  const mods = [card(1, { tags: ['Fair'], category: 'Maps' }), card(2, { tags: ['Fair', 'Cheats'], bytes: 5 * 1024 ** 2 }), card(5), card(9, { adult: true })]
  const ids = (more: Partial<NexusQuery>): number[] => sift(mods, ask({ from: 'saved', sort: 'relevance', ...more }), around).map(({ modId }) => modId)
  expect(ids({})).toEqual([1, 2, 5])
  expect(ids({ tags: ['fair'], noTags: ['Cheats'] })).toEqual([1])
  expect(ids({ categories: ['Maps'] })).toEqual([1])
  expect(ids({ hideMine: true, sort: 'downloads' })).toEqual([2, 1])
  expect(ids({ size: { max: 1 } })).toEqual([1, 5])
  expect(ids({ sort: 'likes', turned: true, search: 'mod', likes: 2 })).toEqual([2, 5])
})

it('keeps mods for later and the ones that were looked at, with their filters', async () => {
  const { nexus, world } = await setUp()
  world.facets = { categoryName: { Sails: 4, None: 0 }, tag: { Fair: 2 }, languageName: {} }
  world.mod = { fileSize: 2048, tags: [{ name: 'Fair' }], modCategory: { name: 'Sails' }, uploader: { name: 'Bob' } }
  const page = await nexus.findMods('gog:1', ask())
  expect(page).toMatchObject({ data: { facets: { categories: [{ name: 'Sails', count: 4 }], tags: [{ name: 'Fair' }] }, mods: [{ tags: ['Fair'], category: 'Sails', bytes: 2 * 1024 ** 2, uploader: 'Bob' }] } })
  expect(await nexus.change({ do: 'save', gameId: 'gog:1', modId: 99, on: true })).toMatchObject({ ok: false })
  await nexus.change({ do: 'save', gameId: 'gog:1', modId: 5, on: true })
  expect(nexus.state.saved).toEqual({ 'gog:1': [5] })
  expect(await nexus.findMods('gog:1', ask({ from: 'saved', tags: ['Fair'] }))).toMatchObject({ data: { total: 1, mods: [{ modId: 5 }] } })
  expect(await nexus.findMods('gog:1', ask({ from: 'recent' }))).toMatchObject({ data: { mods: [] } })
  await nexus.details('gog:1', 5)
  expect(await nexus.findMods('gog:1', ask({ from: 'recent' }))).toMatchObject({ data: { mods: [{ modId: 5 }] } })
  expect(world.saved.recent['gog:1']).toHaveLength(1)
  await nexus.change({ do: 'forgetRecent', gameId: 'gog:1' })
  await nexus.change({ do: 'save', gameId: 'gog:1', modId: 5, on: false })
  expect([world.saved.later, world.saved.recent]).toEqual([{ 'gog:1': [] }, { 'gog:1': [] }])
  // What was saved before there was any of this.
  expect(parseSavedNexus({ adult: true, games: {}, checked: {} })).toEqual({ ...NO_NEXUS(), adult: true })
  expect(parseSavedNexus({ later: { x: [{ modId: '1' }, { modId: 1, name: 'a', author: '', summary: '', version: '', updatedAt: '', pictureUrl: 'https://evil.example/x.png' }] } })!.later.x).toEqual([{ modId: 1, name: 'a', author: '', summary: '', version: '', updatedAt: '', downloads: 0, endorsements: 0 }])
})

it('gets several mods one after another, and opens one page at a time', async () => {
  const { nexus, world, settled } = await setUp()
  await nexus.setKey(KEY)
  const items = [{ modId: 5, fileId: 50, name: 'Sails' }, { modId: 6, fileId: 51, name: 'Oars' }, { modId: 7, name: 'Two files' }, { modId: 5, fileId: 50, name: 'Sails again' }]
  world.files = [fileOf(), fileOf({ fileId: 51 })]
  expect(await nexus.change({ do: 'queue', gameId: 'gog:1', items })).toMatchObject({ ok: true, note: expect.stringContaining('3 mods') })
  await vi.waitFor(() => expect(world.opened).toHaveLength(1))
  expect(nexus.state.queue).toHaveLength(2)
  // Nothing more happens until somebody has clicked on the site.
  await nexus.change({ do: 'goOn' })
  expect(world.opened).toHaveLength(1)
  world.mod = { modId: 6 }
  await nexus.receive(NXM)
  await settled()
  await vi.waitFor(() => expect(world.opened).toHaveLength(2))
  expect(world.opened[1]).toContain('file_id=51')
  await nexus.change({ do: 'cancel', id: nexus.state.downloads.find(({ fileId }) => fileId === 51)!.id })
  await vi.waitFor(() => expect(nexus.state.queue).toMatchObject([{ modId: 7, choose: true, problem: expect.stringContaining('2 main files') }]))
  expect(world.opened).toHaveLength(2)
  await nexus.change({ do: 'unqueue', gameId: 'gog:1' })
  expect(nexus.state.queue).toEqual([])
})

it('lets the list wait while a game is open', async () => {
  const { nexus, world } = await setUp()
  await nexus.change({ do: 'queue', gameId: 'gog:1', items: [{ modId: 5, fileId: 50, name: 'Sails' }, { modId: 6, fileId: 51, name: 'Oars' }] })
  await vi.waitFor(() => expect(nexus.state.downloads).toHaveLength(1))
  world.playing = true
  await nexus.change({ do: 'cancel', id: nexus.state.downloads[0]!.id })
  await vi.waitFor(() => expect(nexus.state).toMatchObject({ paused: expect.stringContaining('game is open'), queue: [{ modId: 6 }] }))
  expect(await nexus.change({ do: 'queue', gameId: 'gog:1', items: [{ modId: 8, name: 'x' }] })).toMatchObject({ ok: false })
  world.playing = false
  world.files = [fileOf({ fileId: 51 })]
  await nexus.change({ do: 'goOn' })
  await vi.waitFor(() => expect(nexus.state).toMatchObject({ queue: [], downloads: [{ fileId: 51 }] }))
})

it('keeps quiet about versions that nobody wants, and learns about mods on the way', async () => {
  const { nexus, world, calls } = await setUp()
  const [a, b] = ['1'.repeat(12), '2'.repeat(12)]
  world.files = [fileOf({ fileId: 50, category: 'OLD_VERSION' }), fileOf({ fileId: 60, version: '1.1', date: 1_710_000_000 })]
  world.mod = { tags: [{ name: 'Version 1.5 Compatible' }], modCategory: { name: 'Sails' }, modRequirements: { nexusRequirements: { nodes: [{ modId: '8', modName: 'Mast', gameId: '7', externalRequirement: false }] } } }
  const source = { domain: 'boatgame', modId: 5, fileId: 50, version: '1.0', at: 1 }
  world.own = [{ id: a, name: 'A', file: 'x', nexus: source, skip: 60 }, { id: b, name: 'B', file: 'x', nexus: source, quiet: true }]
  expect(await nexus.checkUpdates('gog:1', true)).toMatchObject({ ok: true, note: expect.stringContaining('up to date') })
  expect(nexus.state.updates).toEqual({})
  expect(world.learned!.get(a)).toEqual({ category: 'Sails', needs: [{ modId: 8, name: 'Mast' }], made: ['1.5'] })
  world.own = world.own.map(({ skip: _, quiet: __, ...one }) => one)
  expect(Object.keys(nexus.state.updates)).toEqual([a, b])
  await nexus.change({ do: 'every', every: 'never' })
  world.saved.checked = {}
  const before = calls.length
  expect(await nexus.checkUpdates('gog:1', false)).toEqual({ ok: true })
  expect(calls).toHaveLength(before)
})

it('shows what is in a collection, and only mods of this game', async () => {
  const { nexus, world } = await setUp()
  world.collections = { totalCount: 2, nodes: [
    { slug: 'abc123', name: 'All <b>sails</b>', endorsements: 5, overallRating: '91.4', overallRatingCount: 12, user: { name: 'Ann' }, tileImage: { url: 'https://media.nexusmods.com/a.webp' }, latestPublishedRevision: { modCount: 3, totalSize: '1024', adultContent: false } },
    { slug: '../x', name: 'Bad' }, { slug: 'zzz999', name: 'Adults', latestPublishedRevision: { adultContent: true } }
  ] }
  expect(await nexus.findCollections('gog:1', { search: '', sort: 'likes', page: 0 })).toMatchObject({ data: { collections: [{ slug: 'abc123', name: 'All sails', rating: { value: 91, count: 12 }, mods: 3, pictureUrl: 'https://media.nexusmods.com/a.webp' }] } })
  world.own = [{ id: '1'.repeat(12), name: 'Sails', file: 'x', nexus: { domain: 'boatgame', modId: 5, fileId: 40, version: '0', at: 1 } }]
  const file = (modId: number, fileId: number, game = 7, more: object = {}) => ({ fileId, optional: false, file: { fileId, name: 'File', version: '1', sizeInBytes: '10', game: { id: game }, mod: { modId, name: `Mod ${modId}`, status: 'published', ...more } } })
  world.revision = { revisionNumber: 4, installationInfo: 'Read [b]this[/b]', gameVersions: [{ reference: '1.6' }], externalResources: [{ name: 'A tool', optional: true, resourceUrl: 'https://evil.example' }], modFiles: [file(5, 50), file(6, 51), file(6, 52, 99), file(8, 53, 7, { status: 'removed' })] }
  const found = await nexus.collection('gog:1', 'abc123')
  expect(found).toMatchObject({ data: { revision: 4, gameVersions: ['1.6'], elsewhere: [{ name: 'A tool', optional: true }], mods: [{ modId: 5, have: 'mod' }, { modId: 6 }, { modId: 8, gone: true }] } })
  expect(JSON.stringify(found)).not.toContain('evil')
})
