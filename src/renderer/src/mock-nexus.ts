import type { Fomod } from '../../shared/fomod'
import type { PickedMod } from '../../shared/mods'
import type { NexusDetails, NexusDownload, NexusFile, NexusMod, NexusState } from '../../shared/nexus'
import type { LibraryApi, LibrarySnapshot } from '../../shared/types'

/** Made-up mods and sites. `?nexus=`: `key`, `premium`, `expired`, `used`, `vortex`, `on`, `fixed`, `loads`, `updates`, `offer`, `note`, `unknown`, `failed` or `fomod`, also several with commas. */

const MB = 1024 ** 2
const id = (n: number): string => String(n).padStart(12, '0')
const picture = (hue: number, name: string): string => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 616 353"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="hsl(${hue} 45% 38%)"/><stop offset="1" stop-color="hsl(${hue + 50} 50% 18%)"/></linearGradient></defs><rect width="616" height="353" fill="url(#g)"/><circle cx="${120 + (hue % 300)}" cy="120" r="70" fill="hsl(${hue + 30} 60% 60% / .35)"/><path d="M0 353 190 170l110 110 90-80 226 153z" fill="hsl(${hue} 40% 12% / .6)"/><text x="30" y="60" font-family="sans-serif" font-size="30" fill="#fff" opacity=".8">${name}</text></svg>`)}`
const NAMES: [string, string, string][] = [
  ['Clear Skies 2', 'Mirelle', 'Softer clouds, brighter stars and a moon that follows its real phases.'],
  ['Harbour Overhaul', 'Tideworks', 'Rebuilds the harbour with new ships, stalls and sounds of the sea.'],
  ['Lanterns and Lamps', 'oldwick', 'Every lamp gives real light, and guards carry lanterns at night.'],
  ['Better Map', 'Cartogra', 'Shows roads, places that you have not found yet, and your own notes.'],
  ['Quiet Footsteps', 'Plumb', 'New sounds for steps on wood, stone, sand and snow.'],
  ['Cats of the Harbour', 'nine_lives', 'Adds forty cats with their own habits. They cannot be harmed.'],
  ['A Name for a Mod That Is Much Longer than It Has Any Reason to Be', 'Verbose Person', 'A short text.'],
  ['Weather Forecast', 'Isobar', 'Tells you in the evening what the weather is like tomorrow.'],
  ['Second Orchard', 'Pomme', 'A new piece of land with fruit trees and a small story of its own.'],
  ['Hand-drawn Map', 'Inkling', 'Replaces the map with one that looks drawn by hand.'],
  ['Winter Clothes', 'Knit & Co', 'Scarves, hats and warm coats for everybody in town.'],
  ['Menu Without Clutter', 'Lessismore', 'Takes the news and adverts off the main menu.']
]
const mod = (i: number): NexusMod => {
  const [name, author, summary] = NAMES[i % NAMES.length]!
  return { modId: 100 + i, name, author, summary, version: `${1 + (i % 4)}.${i % 7}`, downloads: Math.round(2_400_000 / (i + 1)), endorsements: Math.round(81_000 / (i + 1)), updatedAt: new Date(Date.UTC(2026, 11, 28 - i)).toISOString(), category: 'Visuals', ...(i % 7 !== 6 && { pictureUrl: picture((i * 53) % 360, '') }), ...(i === 10 && { adult: true as const }) }
}
const file = (fileId: number, name: string, version: string, category: NexusFile['category'], bytes: number, text = ''): NexusFile => ({ fileId, name, version, category, bytes, at: `2026-12-${String(10 + (fileId % 18)).padStart(2, '0')}T12:00:00.000Z`, description: text ? [{ kind: 'text', text }] : [], changes: [] })
const FILES = [
  file(17, 'Clear Skies 2', '2.1', 'main', 96 * MB, 'The whole mod. Choose this if you are not sure.'), file(16, 'Clear Skies 2 for slower PCs', '2.1', 'main', 31 * MB, 'The same with smaller pictures.'),
  file(15, 'Red moon', '1.0', 'optional', 4 * MB, 'Needs the main file.'), { ...file(14, 'Source files', '2.1', 'other', 2 * MB), unsupported: true as const }, file(5, 'Clear Skies 2', '2.0', 'old', 95 * MB)
]
const details = (modId: number): NexusDetails => {
  const one = mod(modId - 100)
  return {
    ...one, ...(one.pictureUrl && { largeUrl: one.pictureUrl }), createdAt: '2024-03-02T12:00:00.000Z', files: FILES, expansions: modId === 100 ? ['The Far Coast'] : [],
    needs: modId === 100 ? [{ name: 'Sky Loader', modId: 107, notes: 'Version 3 or later' }, { name: 'Better Map', modId: 103 }, { name: 'Visual C++ Runtime', elsewhere: true }] : [],
    changes: [{ version: '2.1', lines: ['Stars no longer show through mountains.', 'The moon is a little smaller.'] }, { version: '2.0', lines: ['All clouds are new.'] }],
    description: [
      { kind: 'text', text: `${one.summary}\nIt works with a save that you already have, and you can take it out at any time.` }, { kind: 'title', text: 'What it does' }, { kind: 'item', text: 'Twelve kinds of clouds, which come and go slowly.' }, { kind: 'item', text: 'Stars where they really are for the time of the year.' }, { kind: 'item', text: 'Nights that are dark, but not black.' },
      { kind: 'title', text: 'With other mods' }, { kind: 'text', text: 'Put it below other mods for the weather. <b>This is not code</b>, only text that looks like it.' }, { kind: 'title', text: 'Thanks' }, { kind: 'text', text: 'To everybody who sent pictures of clouds.' }
    ]
  }
}

const SETUP: Fomod = {
  name: 'Clear Skies 2', image: 'fomod\\main.png', required: [], also: [], needs: { version: '1.4', of: 'game' },
  steps: [
    { name: 'Size', groups: [
      { name: 'Clouds', kind: 'SelectExactlyOne', options: [
        { name: 'Large pictures', description: 'For graphics cards with 8 GB or more.', image: 'fomod\\large.png', kind: 'Recommended', kinds: [], flags: [{ name: 'size', value: 'large' }], files: [] },
        { name: 'Small pictures', description: 'Hard to tell apart while you play, and much easier on the memory.', image: 'fomod\\small.png', kind: 'Optional', kinds: [], flags: [{ name: 'size', value: 'small' }], files: [] }] },
      { name: 'Extras', kind: 'SelectAny', options: [
        { name: 'Falling stars', description: 'A few each night.', kind: 'Recommended', kinds: [], flags: [], files: [] },
        { name: 'Patch for Harbour Overhaul', description: 'Only for people who have that mod.', kind: 'NotUsable', kinds: [], flags: [], files: [] },
        { name: 'Core files', description: '', kind: 'Required', kinds: [], flags: [], files: [] }] }] },
    { name: 'Only for large pictures', when: { flag: 'size', is: 'large' }, groups: [{ name: 'Moon', kind: 'SelectAtMostOne', options: [
      { name: 'Red moon', description: 'As in the first game.', image: 'fomod\\red.png', kind: 'Optional', kinds: [], flags: [], files: [] }, { name: 'Two moons', description: 'Not in the story, but pretty.', kind: 'Optional', kinds: [], flags: [], files: [] }] }] }
  ]
}

type Api = Pick<LibraryApi, 'pickMod' | 'answerMod' | 'findModPicture' | 'setNexusKey' | 'removeNexusKey' | 'changeNexus' | 'matchNexusGame' | 'findNexusGames' | 'findNexusMods' | 'readNexusMod' | 'downloadNexus' | 'retryNexus' | 'pickNexus' | 'checkNexusUpdates' | 'findNexusOrigins' | 'openNexusLink'>

export function mockNexus(query: string | null, get: () => LibrarySnapshot, update: (patch: Partial<LibrarySnapshot>) => void, pickMod: (gameId: string) => ReturnType<LibraryApi['pickMod']>): { api: Api; state: NexusState } {
  const modes = new Set((query ?? '').split(','))
  const has = (mode: string): boolean => modes.has(mode)
  const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
  const first = get().games.filter((game) => game.installed).sort((a, b) => a.title.localeCompare(b.title))[0]?.id ?? ''
  const load = (n: number, step: NexusDownload['step'], more: Partial<NexusDownload> = {}): NexusDownload => ({ id: id(n), gameId: first, modId: 100 + n, fileId: n, mod: NAMES[n]![0], file: 'Main file', version: '2.1', step, done: 0, total: 96 * MB, ...more })
  let state: NexusState = {
    account: has('premium') ? 'premium' : has('key') || has('used') ? 'free' : has('expired') ? 'expired' : 'none', adult: false,
    ...((has('key') || has('premium') || has('used')) && { limits: { hour: { left: has('used') ? 0 : 497, resetAt: '2026-12-30T21:00:00.000Z' }, day: { left: has('used') ? 0 : 19_874, resetAt: '2026-12-31T00:00:00.000Z' } } }),
    links: { on: has('on') || has('fixed'), ...((has('vortex') || has('on')) && { owner: 'Vortex' }), ...(has('fixed') && { fixed: true }) },
    downloads: has('loads') ? [load(1, 'loading', { done: 41 * MB, speed: 11.3 * MB }), load(2, 'site'), load(3, 'ready', { done: 96 * MB, verified: true }), load(4, 'failed', { error: 'The link from the site is no longer good, or it is for another account. Click the button on the site again.' })] : [],
    updates: has('updates') ? { [id(3)]: { fileId: 17, version: '2.4', file: 'Better Map', at: '2026-12-27T12:00:00.000Z', changes: ['Roads that were built during the story show up.', 'You can write longer notes.', 'Opens faster on large maps.'] } } : {}, checked: {},
    ...(has('offer') && { offer: { id: id(9), mod: 'Harbour Overhaul', file: 'Harbour Overhaul 1.1', game: 'Sample Game', gameIds: [first] } }), ...(has('note') && { note: 'The link from the browser is too old. Click the button on the site again.' })
  }
  const change = (patch: Partial<NexusState>): void => { state = { ...state, ...patch }; update({ nexus: state }) }
  const patch = (one: string, next: Partial<NexusDownload>): void => change({ downloads: state.downloads.map((all) => (all.id === one ? { ...all, ...next } : all)) })
  const fetchFile = async (one: string): Promise<void> => {
    for (let done = 0; done <= 96; done += 8) {
      if (!state.downloads.some((all) => all.id === one)) return
      patch(one, { step: 'loading', done: done * MB, speed: 32 * MB, error: undefined })
      await wait(250)
    }
    patch(one, { step: 'checking' })
    await wait(300)
    patch(one, { step: 'ready', verified: true })
  }
  const failed = { ok: false, error: 'Nexus Mods did not answer. Try again later.' } as const
  const game = { id: 1, domain: 'samplegame', name: 'Sample Game', mods: 4812 }
  const others = ['Sample Game 2', 'Sample Game: Remastered', 'Another Sample'].map((name, i) => ({ id: 2 + i, domain: `sample${i}`, name, mods: 300 - i * 90 }))
  let known = !has('unknown')
  let choices: PickedMod | undefined
  const pick = async (gameId: string) => {
    const answer = await pickMod(gameId)
    if (!has('fomod') || !answer.ok || !answer.picked) return answer
    choices = answer.picked
    return { ok: true as const, picked: { ...answer.picked, fomod: { setup: SETUP, files: {} } } }
  }
  return {
    state,
    api: {
      pickMod: pick,
      answerMod: async () => { await wait(200); return { ok: true, picked: choices! } },
      findModPicture: async (_token, path) => picture(path.length * 23, path.split('\\').at(-1)!.replace('.png', '')),
      async setNexusKey(key) {
        await wait(500)
        if (key.length < 20) return { ok: false, error: 'Nexus Mods did not accept this key. Check it and try again.' }
        change({ account: 'free', limits: { hour: { left: 500 }, day: { left: 20_000 } } })
        return { ok: true }
      },
      removeNexusKey: async () => { const { limits: _, ...rest } = state; state = rest; change({ account: 'none' }); return { ok: true } },
      async changeNexus(what) {
        if (what.do === 'adult') change({ adult: what.on })
        if (what.do === 'links') change({ links: { ...state.links, on: what.on } })
        if (what.do === 'cancel') change({ downloads: state.downloads.filter((one) => one.id !== what.id) })
        if (what.do === 'offer') { const { offer: _, ...rest } = state; state = rest; change({}) }
        if (what.do === 'game') known = true
        return { ok: true }
      },
      matchNexusGame: async () => { await wait(150); return has('failed') ? failed : { ok: true, at: Date.now(), data: known ? { game, others: [] } : { others } } },
      findNexusGames: async () => ({ ok: true, at: Date.now(), data: others }),
      async findNexusMods(_game, { search, page }) {
        await wait(250)
        const mods = Array.from({ length: 24 }, (_, i) => mod(i + page * 24)).filter(({ name, adult }) => (state.adult || !adult) && name.toLowerCase().includes(search.toLowerCase()))
        return { ok: true, at: Date.now(), data: { mods, total: search ? mods.length : 4812, ...(!search && { next: page + 1 }) } }
      },
      readNexusMod: async (_game, modId) => { await wait(200); return { ok: true, at: Date.now(), data: details(modId) } },
      async downloadNexus(gameId, modId, fileId, updates) {
        const one: NexusDownload = { id: id(50 + state.downloads.length), gameId, modId, fileId, mod: mod(modId - 100).name, file: 'Main file', version: '2.1', step: state.account === 'premium' ? 'link' : 'site', done: 0, total: 96 * MB, ...(updates && { updates }) }
        change({ downloads: [...state.downloads, one] })
        if (state.account === 'premium') void fetchFile(one.id)
        return { ok: true }
      },
      retryNexus: async (one) => { void fetchFile(one); return { ok: true } },
      pickNexus: async (one) => {
        const download = state.downloads.find((all) => all.id === one)
        const answer = await pick(download!.gameId)
        return answer.ok && answer.picked && download?.updates ? { ok: true, picked: { ...answer.picked, updates: { name: 'Better Map', on: true, from: '1.0', to: '2.4' } } } : answer
      },
      checkNexusUpdates: async (_game, now) => ({ ok: true, ...(now && { note: 'Your mods from Nexus Mods are up to date.' }) }),
      findNexusOrigins: async () => { await wait(300); return { ok: true, at: Date.now(), data: [{ modId: 100, mod: 'Clear Skies 2', files: FILES, sure: false }, { modId: 107, mod: 'Weather Forecast', files: FILES, sure: false }] } },
      openNexusLink: async () => ({ ok: true })
    }
  }
}
