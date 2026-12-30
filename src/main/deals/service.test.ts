import { expect, it } from 'vitest'
import { parseSavedAnswers, Services, type SavedAnswers } from './service'

const HOUR = 3_600_000
const URL_A = 'https://prices.example/a'

function setUp(respond: (url: string) => Response | Promise<Response>, saved: SavedAnswers = {}) {
  const world = { now: 1_000 * HOUR, online: true, asked: [] as string[], agents: [] as unknown[], saved }
  const services = new Services({
    system: {
      fetch: async (url, init) => {
        world.asked.push(String(url))
        world.agents.push(new Headers(init?.headers).get('user-agent'))
        return respond(String(url))
      },
      sleep: async () => {}
    },
    userAgent: 'GameLibrary/1.2.3',
    cache: { load: async () => structuredClone(world.saved), save: async (answers) => void (world.saved = structuredClone(answers)) },
    online: () => world.online,
    now: () => world.now
  })
  return { world, services }
}

it('asks once while an answer is young, also after a restart', async () => {
  const { world, services } = setUp(() => Response.json([1]))
  await Promise.all([services.get('Shop', URL_A, { hours: 1 }), services.get('Shop', URL_A, { hours: 1 })])
  world.now += HOUR / 2
  expect(await services.get('Shop', URL_A, { hours: 1 })).toEqual({ body: [1], at: 1_000 * HOUR })
  expect(world).toMatchObject({ asked: [URL_A], agents: ['GameLibrary/1.2.3'] })

  const later = setUp(() => Response.json([2]), world.saved)
  later.world.now = world.now
  expect((await later.services.get('Shop', URL_A, { hours: 1 })).body).toEqual([1])
  later.world.now += HOUR
  expect((await later.services.get('Shop', URL_A, { hours: 1 })).body).toEqual([2])
})

it.each([
  ['a fault of the service', () => new Response('', { status: 500 }), true, 'Shop did not answer. Try again later.'],
  ['an answer that is no JSON', () => new Response('<html>'), true, 'Shop did not answer. Try again later.'],
  ['an answer that is far too large', () => new Response('1'.repeat(5 * 1024 * 1024)), true, 'Shop did not answer. Try again later.'],
  ['no internet', () => Promise.reject(new TypeError('fetch failed')), false, 'This PC is not connected to the internet.']
])('gives the last answer and says why after %s', async (_, respond, online, why) => {
  const { world, services } = setUp(respond, { [URL_A]: { at: 995 * HOUR, body: 'old' } })
  world.online = online
  expect(await services.get('Shop', URL_A, { hours: 1 })).toEqual({ body: 'old', at: 995 * HOUR, old: why })
  await expect(services.get('Shop', 'https://prices.example/new', { hours: 1 })).rejects.toThrow(why)
})

it('leaves a service alone for as long as it asks', async () => {
  let busy = true
  const { world, services } = setUp(() => (busy ? new Response('', { status: 429, headers: { 'Retry-After': '600' } }) : Response.json('yes')))
  await expect(services.ask('Shop', URL_A)).rejects.toThrow('Try again in 10 minutes.')
  busy = false
  world.now += 5 * 60_000
  await expect(services.ask('Shop', URL_A)).rejects.toThrow('Try again in 5 minutes.')
  expect(world.asked).toHaveLength(1)
  expect(await services.ask('Other', URL_A)).toBe('yes')
  world.now += 5 * 60_000
  expect(await services.ask('Shop', URL_A)).toBe('yes')
})

it('asks one service one thing at a time, and goes on after a failure', async () => {
  let open = 0
  let most = 0
  const { services } = setUp(async (url) => {
    most = Math.max(most, ++open)
    await new Promise((done) => setTimeout(done, 1))
    open--
    if (url.endsWith('1')) throw new TypeError('fetch failed')
    return Response.json(url)
  })
  const answers = await Promise.allSettled([1, 2, 3].map((n) => services.get('Shop', `https://prices.example/${n}`, { hours: 1 })))
  expect([most, answers.map(({ status }) => status)]).toEqual([1, ['rejected', 'fulfilled', 'fulfilled']])
})

it('lets what the user waits for go before what can wait', async () => {
  const { world, services } = setUp((url) => Response.json(url))
  const at = (n: number) => `https://prices.example/${n}`
  await Promise.all([services.ask('Shop', at(1), 0, true), services.ask('Shop', at(2), 0, true), services.ask('Shop', at(3)), services.ask('Shop', at(4))])
  expect(world.asked).toEqual([1, 3, 4, 2].map(at))
})

it('does not keep answers for ever', async () => {
  const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`https://prices.example/${i}`, { at: (i < 5 ? 100 : 990) * HOUR + i, body: i }]))
  const { world, services } = setUp(() => Response.json(1), many)
  await services.get('Shop', URL_A, { hours: 1 })
  expect(Object.keys(world.saved)).toHaveLength(60)
  expect(world.saved['https://prices.example/2']).toBeUndefined()
})

it('starts again with a damaged file', () => {
  expect([null, [], 'x', { [URL_A]: { body: 1 } }].map(parseSavedAnswers)).toEqual([undefined, undefined, undefined, undefined])
})
