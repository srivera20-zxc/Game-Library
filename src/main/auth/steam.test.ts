import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, onTestFinished, test } from 'vitest'
import { fakeSystem, makeFiles } from '../providers/testing'
import type { Fetch } from '../providers/system'
import { SecretFile, type Cipher } from './secret-file'
import { parseMostRecentSteamId, parseSavedSteam, SteamAccount, steamIdFromActiveUser } from './steam'

const ID = '76561197960287930'
const OTHER_ID = '76561197960287931'
const KEY = '0123456789abcdef0123456789abcdef'
const loginUsers = (recent: string): string =>
  `"users" { "${OTHER_ID}" { "AccountName" "a" "MostRecent" "0" } "${ID}" { "AccountName" "b" "MostRecent" "${recent}" } }`

/** Reversible, and unreadable enough to show that nothing is written as plain text. */
function fakeCipher(): Cipher & { available: boolean } {
  const flip = (data: Uint8Array): Uint8Array => data.map((byte) => byte ^ 0xa5)
  return {
    available: true,
    async isAvailable() {
      return this.available
    },
    encrypt: async (text) => flip(Buffer.from(text)),
    decrypt: async (data) => Buffer.from(flip(data)).toString('utf8')
  }
}

async function steam({ users = loginUsers('1'), saved, activeUser }: { users?: string; saved?: object; activeUser?: string } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'game-library-auth-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const path = join(directory, 'sign-in-steam.bin')
  const cipher = fakeCipher()
  if (saved) await writeFile(path, await cipher.encrypt(JSON.stringify(saved)))
  const state = {
    answer: undefined as (() => Response | Promise<Response>) | undefined,
    calls: [] as { url: URL; headers: Headers }[]
  }
  const fetch: Fetch = async (address, init = {}) => {
    init.signal?.throwIfAborted()
    const url = new URL(address)
    expect(url.origin).toBe('https://api.steampowered.com')
    expect(init.redirect).toBe('error')
    state.calls.push({ url, headers: new Headers(init.headers) })
    if (state.answer) return state.answer()
    if (url.pathname.includes('GetPlayerSummaries')) return Response.json({ response: { players: [{ personaname: 'Player' }] } })
    return Response.json({ response: { game_count: 1, games: [{ appid: 10, name: 'Game', playtime_forever: 5 }] } })
  }
  const run = async (_program: string, args: string[]): Promise<string> => {
    expect(args).toContain('ActiveUser')
    return `\r\n    ActiveUser    REG_DWORD    ${activeUser}\r\n`
  }
  const steamPath = await makeFiles({ 'config/loginusers.vdf': users })
  const open = () =>
    new SteamAccount({ file: new SecretFile(path, cipher, parseSavedSteam), system: fakeSystem({ fetch, ...(activeUser && { run }) }), steamPath })
  return { account: open(), open, state, cipher, directory, path }
}

test('a key is checked, sent only in a header, stored encrypted, and works after a restart', async () => {
  const { account, open, state, path } = await steam()
  expect(await account.fetchOwnedGames()).toBeNull()
  expect(await account.setKey(KEY)).toEqual({ ok: true })
  expect(await account.getStatus()).toEqual({ connection: 'connected', accountName: 'Player' })
  expect(await open().getStatus()).toEqual({ connection: 'connected', accountName: 'Player' })
  expect(await open().fetchOwnedGames()).toMatchObject({ response: { game_count: 1 } })
  for (const { url, headers } of state.calls) {
    expect(headers.get('x-webapi-key')).toBe(KEY)
    expect(url.href).not.toContain(KEY)
    expect(url.searchParams.get('steamid') ?? url.searchParams.get('steamids')).toBe(ID)
  }
  expect((await readFile(path)).toString('latin1')).not.toMatch(new RegExp(`${KEY}|${ID}|Player`))
})

test('a key saved by an earlier version still works', async () => {
  const { account, state } = await steam({ saved: { method: 'key', key: KEY, steamId: OTHER_ID, accountName: 'Before' } })
  expect(await account.getStatus()).toEqual({ connection: 'connected', accountName: 'Before' })
  expect(await account.fetchOwnedGames()).not.toBeNull()
  expect(state.calls[0]?.url.searchParams.get('steamid')).toBe(OTHER_ID)
})

test('a login session saved by an earlier version is deleted, not used', async () => {
  const { account, state, directory } = await steam({ saved: { method: 'session', steamId: ID, cookies: [{ name: 'a', value: 'b' }] } })
  expect(await account.getStatus()).toEqual({ connection: 'disconnected' })
  expect(await account.fetchOwnedGames()).toBeNull()
  expect(state.calls).toEqual([])
  expect(await readdir(directory)).toEqual([])
})

test('a rejected new key is not kept and leaves the saved one alone', async () => {
  const { account, state, path } = await steam()
  await account.setKey(KEY)
  const before = await readFile(path)
  state.answer = () => new Response('Unauthorized', { status: 401 })
  const result = await account.setKey('f'.repeat(32))
  expect(result).toEqual({ ok: false, error: expect.stringContaining('did not accept') })
  expect(await readFile(path)).toEqual(before)
  expect((await account.getStatus()).connection).toBe('connected')
})

test('a saved key that Steam rejects is expired until it works again, and an outage is not', async () => {
  const { account, open, state, directory } = await steam()
  await account.setKey(KEY)
  state.answer = () => new Response(null, { status: 503 })
  await expect(account.fetchOwnedGames()).rejects.toThrow('503')
  expect((await account.getStatus()).connection).toBe('connected')
  state.answer = () => new Response(null, { status: 403 })
  await expect(account.fetchOwnedGames()).rejects.toThrow('no longer accepts')
  expect(await open().getStatus()).toEqual({ connection: 'expired', accountName: 'Player' })
  state.answer = undefined
  await account.fetchOwnedGames()
  expect((await account.getStatus()).connection).toBe('connected')

  state.answer = () => new Response(null, { status: 403 })
  await account.fetchOwnedGames().catch(() => undefined)
  expect(await account.disconnect()).toEqual({ ok: true })
  expect(await account.getStatus()).toEqual({ connection: 'disconnected' })
  expect(await readdir(directory)).toEqual([])
})

test('a key file that cannot be decrypted counts as expired and can be removed', async () => {
  const { path, open, directory } = await steam()
  await writeFile(path, 'from another PC')
  const account = open()
  expect(await account.getStatus()).toEqual({ connection: 'expired' })
  await expect(account.fetchOwnedGames()).rejects.toThrow('could not be read')
  await account.disconnect()
  expect(await readdir(directory)).toEqual([])
})

test('network errors never repeat the address or the key', async () => {
  const { account, state } = await steam()
  await account.setKey(KEY)
  state.answer = () => Promise.reject(new TypeError(`request with ${KEY} for ${ID} failed`))
  await expect(account.fetchOwnedGames()).rejects.toThrow(/^Steam could not be reached\.$/)
})

test('disconnecting while a key is being checked brings nothing back', async () => {
  const { account, state, directory } = await steam()
  let answer!: (response: Response) => void
  state.answer = () => new Promise((resolve) => (answer = resolve))
  const adding = account.setKey(KEY).catch((error: Error) => error)
  await expect.poll(() => state.calls.length).toBe(1)
  expect(await account.disconnect()).toEqual({ ok: true })
  answer(Response.json({ response: { game_count: 0 } }))
  expect(await adding).toBeInstanceOf(Error)
  expect(await account.getStatus()).toEqual({ connection: 'disconnected' })
  expect(await readdir(directory)).toEqual([])
})

test('a key needs the account that was used last on this PC', async () => {
  const { account, state } = await steam({ users: loginUsers('0') })
  expect(await account.setKey(KEY)).toEqual({ ok: false, error: expect.stringContaining('not found') })
  expect(state.calls).toEqual([])
  expect(parseMostRecentSteamId(loginUsers('1'))).toBe(ID)
})

test('newer Steam versions have no MostRecent mark, so the latest login counts', () => {
  const user = (id: string, time: number) => `"${id}" { "AccountName" "a" "AutoLogin" "1" "timestamp" "${time}" }`
  expect(parseMostRecentSteamId(`"users" { ${user(OTHER_ID, 100)} ${user(ID, 200)} }`)).toBe(ID)
  expect(parseMostRecentSteamId(`"users" { ${user(ID, 200)} ${user(OTHER_ID, 100)} }`)).toBe(ID)
  expect(parseMostRecentSteamId('"users" { }')).toBeUndefined()
})

test('the account signed in to Steam now comes before the one in the file', async () => {
  const { account, state } = await steam({ activeUser: '0x56bb' })
  expect(await account.setKey(KEY)).toEqual({ ok: true })
  expect(state.calls[0]?.url.searchParams.get('steamid')).toBe(OTHER_ID)
  const signedOut = await steam({ activeUser: '0x0' })
  expect(await signedOut.account.setKey(KEY)).toEqual({ ok: true })
  expect(signedOut.state.calls[0]?.url.searchParams.get('steamid')).toBe(ID)
  expect(steamIdFromActiveUser('nonsense')).toBeUndefined()
})

test('a key is refused when it could not be stored safely', async () => {
  const { account, cipher, state, directory } = await steam()
  cipher.available = false
  await expect(account.setKey(KEY)).rejects.toThrow('cannot encrypt')
  expect(state.calls).toEqual([])
  expect(await readdir(directory)).toEqual([])
})
