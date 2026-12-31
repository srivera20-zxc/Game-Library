import type { Fomod } from '../../shared/fomod'
import type { PickedMod } from '../../shared/mods'
import type { CollectionDetails, NexusCollection, NexusDetails, NexusDownload, NexusFacets, NexusFile, NexusMod, NexusState } from '../../shared/nexus'
import type { LibraryApi, LibrarySnapshot } from '../../shared/types'

/** Made-up mods and sites. `?nexus=`: `key`, `premium`, `expired`, `used`, `vortex`, `on`, `fixed`, `loads`, `updates`, `queue`, `saved`, `offer`, `note`, `unknown`, `failed` or `fomod`, also several with commas. */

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
const CATEGORIES: [string, number][] = [['Animals', 212], ['Buildings', 318], ['Characters', 604], ['Clothing', 377], ['Gameplay', 811], ['Interface', 402], ['Items', 298], ['Maps', 187], ['Misc', 356], ['Performance', 64], ['Quests', 143], ['Sound', 119], ['Visuals', 751], ['Weather', 170]]
const TAGS: [string, number][] = [['Lore-Friendly', 1204], ['Fair and balanced', 988], ['High-Res Textures', 640], ['Quality of Life', 1410], ['Not Safe for Streams', 37], ['Translation', 702], ['Overhaul', 96], ['Bug Fixes', 233], ['Lighting', 148], ['Seasonal', 81], ['Controller Support', 54], ['Tools', 129]]
const FACETS: NexusFacets = { categories: CATEGORIES.map(([name, count]) => ({ name, count })), tags: TAGS.map(([name, count]) => ({ name, count })), languages: [{ name: 'English', count: 4120 }, { name: 'German', count: 164 }, { name: 'French', count: 131 }, { name: 'Spanish', count: 98 }] }
const COLLECTIONS: NexusCollection[] = ['Cosy Harbour', 'First Winter', 'Only What Is Needed', 'All the Weather', 'Night Walks', 'For Slower PCs'].map((name, i) => ({ slug: `mock${i}a`, name, author: NAMES[i]![1], summary: 'A small set of mods that work well together, without changing how the game plays.', endorsements: 2100 - i * 300, downloads: 88_000 - i * 9000, rating: { value: 98 - i, count: 210 }, updatedAt: '2026-12-10T12:00:00.000Z', category: 'Gameplay', pictureUrl: picture((i * 61 + 20) % 360, ''), mods: 24 + i * 9, bytes: (900 + i * 400) * MB }))
const collection = (): CollectionDetails => ({ revision: 4, words: 'Made for a quiet winter evening.\nStart a new save if you can.', gameVersions: ['1.6'], bytes: 1400 * MB, elsewhere: [{ name: 'Visual C++ Runtime' }], mods: NAMES.map(([name, author], i) => ({ modId: 100 + i, fileId: 17 + i * 100, name, file: name, version: '2.1', author, bytes: (4 + i * 23) * MB, category: CATEGORIES[(i * 5) % CATEGORIES.length]![0], ...(i > 8 && { optional: true as const }), ...(i === 7 && { gone: true as const }), ...((i === 3 || i === 4) && { have: i === 3 ? ('file' as const) : ('mod' as const) }) })) })
const mod = (i: number): NexusMod => {
  const [name, author, summary] = NAMES[i % NAMES.length]!
  return { modId: 100 + i, name, author, summary, version: `${1 + (i % 4)}.${i % 7}`, downloads: Math.round(2_400_000 / (i + 1)), endorsements: Math.round(81_000 / (i + 1)), updatedAt: new Date(Date.UTC(2026, 11, 28 - i)).toISOString(), category: CATEGORIES[(i * 5) % CATEGORIES.length]![0], tags: TAGS.filter((_, at) => (at * 3 + i) % 4 === 0).map(([tag]) => tag), bytes: (3 + (i * 71) % 900) * MB, createdAt: '2025-03-02T12:00:00.000Z', ...(i % 7 !== 6 && { pictureUrl: picture((i * 53) % 360, '') }), ...(i === 10 && { adult: true as const }) }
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

type Api = Pick<LibraryApi, 'findNexusCollections' | 'readNexusCollection' | 'pickMod' | 'answerMod' | 'findModPicture' | 'setNexusKey' | 'removeNexusKey' | 'changeNexus' | 'matchNexusGame' | 'findNexusGames' | 'findNexusMods' | 'readNexusMod' | 'downloadNexus' | 'retryNexus' | 'pickNexus' | 'checkNexusUpdates' | 'findNexusOrigins' | 'openNexusLink'>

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
    queue: has('queue') ? [{ id: id(80), gameId: first, modId: 101, name: 'Harbour Overhaul', problem: 'It has more than one main file. Choose one on its page.', choose: true }, { id: id(81), gameId: first, modId: 107, name: 'Weather Forecast' }, { id: id(82), gameId: first, modId: 108, name: 'Second Orchard' }] : [], every: 'day', saved: has('saved') ? { [first]: [102, 105] } : {}, behind: has('updates') ? { [first]: 2 } : {},
    updates: has('updates') ? { [id(3)]: { fileId: 17, version: '2.4', file: 'Better Map', at: '2026-12-27T12:00:00.000Z', changes: ['Roads that were built during the story show up.', 'You can write longer notes.', 'Opens faster on large maps.'] }, [id(8)]: { fileId: 6, version: '1.3', file: 'Quiet Footsteps', at: '2026-12-26T12:00:00.000Z', changes: [] } } : {}, checked: {},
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
  const recent = [104, 109]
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
        if (what.do === 'every') change({ every: what.every })
        if (what.do === 'save') { const rest = (state.saved[what.gameId] ?? []).filter((one) => one !== what.modId); change({ saved: { ...state.saved, [what.gameId]: what.on ? [what.modId, ...rest] : rest } }) }
        if (what.do === 'forgetRecent') recent.length = 0
        if (what.do === 'queue') { change({ queue: [...state.queue, ...what.items.map((item, i) => ({ ...item, id: id(500 + state.queue.length + i), gameId: what.gameId }))] }); return { ok: true, note: `${what.items.length === 1 ? '1 mod is' : `${what.items.length} mods are`} in the list. The app gets them one after another.` } }
        if (what.do === 'unqueue') change({ queue: state.queue.filter((one) => what.id !== undefined && one.id !== what.id) })
        if (what.do === 'goOn') change({ queue: state.queue.map(({ problem: _, choose: __, ...one }) => one) })
        return { ok: true }
      },
      matchNexusGame: async () => { await wait(150); return has('failed') ? failed : { ok: true, at: Date.now(), data: known ? { game, others: [] } : { others } } },
      findNexusGames: async () => ({ ok: true, at: Date.now(), data: others }),
      async findNexusMods(gameId, { from, search, categories, tags, noTags, author, likes = 0, downloads = 0, sort, turned, page }) {
        await wait(250)
        const kept = from === 'saved' ? (state.saved[gameId] ?? []) : from === 'recent' ? recent : undefined
        const mods = (kept ? kept.map((one) => mod(one - 100)) : Array.from({ length: 24 }, (_, i) => mod(i + page * 24)))
          .filter((one) => (state.adult || !one.adult) && one.name.toLowerCase().includes(search.toLowerCase()) && one.author.toLowerCase().includes(author.toLowerCase()) && (categories.length === 0 || categories.includes(one.category!)) && tags.every((tag) => one.tags!.includes(tag)) && !noTags.some((tag) => one.tags!.includes(tag)) && one.endorsements >= likes && one.downloads >= downloads)
        if (sort === 'name') mods.sort((a, b) => a.name.localeCompare(b.name))
        if (turned) mods.reverse()
        const all = !kept && !search && categories.length + tags.length + noTags.length === 0 && !author
        return { ok: true, at: Date.now(), data: { mods, total: all ? 4812 : mods.length, ...(all && { next: page + 1 }), ...(page === 0 && !kept && { facets: FACETS }) } }
      },
      async findNexusCollections(_game, { search }) { await wait(200); const collections = COLLECTIONS.filter(({ name }) => name.toLowerCase().includes(search.toLowerCase())); return { ok: true, at: Date.now(), data: { collections, total: collections.length } } },
      readNexusCollection: async () => { await wait(200); return { ok: true, at: Date.now(), data: collection() } },
      readNexusMod: async (_game, modId) => { await wait(200); recent.splice(0, recent.length, modId, ...recent.filter((one) => one !== modId)); return { ok: true, at: Date.now(), data: details(modId) } },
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
