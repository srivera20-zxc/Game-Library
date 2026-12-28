import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isNewer, parseRelease, Updater } from './updater'

const FILE = Buffer.from('the installer '.repeat(1000))
const digest = `sha256:${createHash('sha256').update(FILE).digest('hex')}`
const release = (over: object = {}, asset: object = {}) => ({
  tag_name: 'v1.2.0', draft: false, prerelease: false, body: 'Hello\n\n### New\n- **One** thing\n- `Two`\n\n### Old\n- Three',
  assets: [{ name: 'Game-Library-Setup-1.2.0.exe', size: FILE.length, digest, browser_download_url: 'https://elsewhere.invalid/x.exe', ...asset }], ...over
})

it('compares versions by number', () => {
  expect([['0.10.0', '0.9.9'], ['1.0.0', '0.99.99'], ['0.7.3', '0.7.2']].map(([a, b]) => isNewer(a!, b!))).toEqual([true, true, true])
  expect([['0.7.2', '0.7.2'], ['0.7.2', '0.8.0'], ['0.9.9', '0.10.0']].map(([a, b]) => isNewer(a!, b!))).toEqual([false, false, false])
})

it('reads a release, and makes the address itself', () => {
  expect(parseRelease(release())).toMatchObject({ version: '1.2.0', changes: ['One thing', 'Two'], url: 'https://github.com/srivera20-zxc/Game-Library/releases/download/v1.2.0/Game-Library-Setup-1.2.0.exe' })
  const wrong = [null, {}, release({ draft: true }), release({ prerelease: true }), release({ tag_name: 'v1.2.0/../x' }), release({}, { name: 'other.exe' }), release({}, { digest: null }), release({}, { digest: 'md5:1' }), release({}, { size: 1e12 })]
  expect(wrong.map(parseRelease)).toEqual(wrong.map(() => undefined))
})

describe('Updater', () => {
  let folder: string
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'gl-update-')) })
  afterEach(() => rm(folder, { recursive: true, force: true }))
  const setUp = ({ version = '1.1.0', answer = release() as unknown, file = FILE, on = true } = {}) => {
    const install = vi.fn()
    const get = vi.fn(async (url: string | URL | Request) => String(url).startsWith('https://api.github.com/') ? new Response(JSON.stringify(answer)) : new Response(new Uint8Array(file)))
    const updater = new Updater({ version, folder: join(folder, 'updates'), isOn: () => on, install, fetch: get as typeof fetch })
    return { updater, install, get }
  }

  it('gets the installer only when asked, and starts it when it is the right file', async () => {
    const { updater, install, get } = setUp()
    expect(await updater.check()).toEqual({ ok: true, note: 'Version 1.2.0 is available.' })
    expect(updater.state).toEqual({ version: '1.2.0', changes: ['One thing', 'Two'] })
    expect(get).toHaveBeenCalledTimes(1)
    const seen: (number | undefined)[] = []
    updater.onChange = () => seen.push(updater.state?.progress)
    expect(await updater.update()).toEqual({ ok: true })
    expect([seen[0], seen.at(-1)]).toEqual([0, 1])
    const path = join(folder, 'updates', 'Game-Library-Setup-1.2.0.exe')
    expect(install.mock.calls).toEqual([[path]])
    expect(await readFile(path)).toEqual(FILE)
  })

  it.each([['another file', Buffer.from(FILE).fill('x')], ['a longer file', Buffer.concat([FILE, FILE])], ['half a file', FILE.subarray(0, 50)]])('does not start %s', async (_name, file) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { updater, install } = setUp({ file })
    await updater.check()
    expect(await updater.update()).toMatchObject({ ok: false, error: expect.stringContaining('damaged') })
    expect(install).not.toHaveBeenCalled()
    expect(updater.state?.progress).toBeUndefined()
    expect(updater.state?.problem).toContain('damaged')
    expect(await readdir(folder)).toEqual([])
  })

  it('has nothing to offer when this is the newest version, or GitHub cannot be reached', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { updater } = setUp({ version: '1.2.0' })
    expect(await updater.check()).toEqual({ ok: true, note: 'You have the newest version.' })
    expect(updater.state).toBeUndefined()
    expect(await updater.update()).toMatchObject({ ok: false })
    const other = setUp()
    other.get.mockRejectedValue(new TypeError('fetch failed'))
    expect(await other.updater.check()).toMatchObject({ ok: false })
  })

  it('looks by itself after the start and every day, unless that is off', async () => {
    vi.useFakeTimers()
    try {
      const { updater, get } = setUp()
      const off = setUp({ on: false })
      updater.start()
      off.updater.start()
      await vi.advanceTimersByTimeAsync(31_000)
      expect(get).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
      expect(get).toHaveBeenCalledTimes(2)
      updater.close()
      off.updater.close()
      await vi.advanceTimersByTimeAsync(48 * 60 * 60 * 1000)
      expect(get).toHaveBeenCalledTimes(2)
      expect(off.get).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
