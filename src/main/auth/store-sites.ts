import type { AccountStore, LibraryGame } from '../../shared/types'
import { battleNetTitle } from '../providers/battlenet'
import { EA_OFFER } from '../providers/ea'
import { GOG_ID } from '../providers/gog'
import { asArray, asCount, asObject, asText, httpsUrl } from '../providers/system'
import { ubisoftId } from '../providers/ubisoft'
import { SignedOut, type Ask, type SignedIn, type StoreSite } from './store-account'

/** No store has more, and a wrong answer must not keep the app asking. */
const MOST_PAGES = 100

/** Editions and regions can come as entries of their own. */
const once = (games: LibraryGame[]): LibraryGame[] => [...new Map([...games].reverse().map((game) => [game.id, game])).values()].reverse()

async function gogAccount(ask: Ask): Promise<string | undefined> {
  const { isLoggedIn, username } = asObject(await ask('https://menu.gog.com/v1/account/basic'))
  return isLoggedIn === true ? (asText(username) ?? '') : undefined
}

/** Hours and last played. Only an extra, so failing is fine. */
async function gogTimes(ask: Ask, username: string): Promise<Map<string, Pick<LibraryGame, 'playtimeMinutes' | 'lastPlayedAt'>>> {
  const times = new Map<string, Pick<LibraryGame, 'playtimeMinutes' | 'lastPlayedAt'>>()
  try {
    for (let page = 1, pages = 1; username && page <= Math.min(pages, MOST_PAGES); page++) {
      const answer = asObject(await ask(`https://www.gog.com/u/${encodeURIComponent(username)}/games/stats?sort=recent_playtime&order=desc&page=${page}`))
      pages = asCount(answer.pages) ?? 1
      for (const { game, stats } of asArray(asObject(answer._embedded).items).map(asObject)) {
        const { playtime, lastSession } = asObject(Object.values(asObject(stats))[0])
        const last = Date.parse(asText(lastSession) ?? '')
        times.set(String(asObject(game).id), { playtimeMinutes: asCount(playtime), ...(last > 0 && { lastPlayedAt: new Date(last).toISOString() }) })
      }
    }
  } catch {
    // The games show without them.
  }
  return times
}

const gog: StoreSite = {
  store: 'gog',
  name: 'GOG',
  signInUrl: 'https://www.gog.com/account/',
  cookieDomains: ['gog.com'],
  mayBeDone: ({ hostname, hash }) => hostname === 'www.gog.com' && !hash.includes('openlogin'),
  async check(ask) {
    const accountName = await gogAccount(ask)
    return accountName === undefined ? undefined : { accountName }
  },
  async fetchGames(ask) {
    const accountName = await gogAccount(ask)
    if (accountName === undefined) throw new SignedOut()
    const games: LibraryGame[] = []
    for (let page = 1, pages = 1; page <= Math.min(pages, MOST_PAGES); page++) {
      const answer = asObject(await ask(`https://www.gog.com/account/getFilteredProducts?hiddenFlag=0&mediaType=1&page=${page}&sortBy=title`))
      // Without a list, an empty library would take the place of the last good one.
      if (!Array.isArray(answer.products)) throw new Error('GOG returned no game list.')
      pages = asCount(answer.totalPages) ?? 1
      for (const { id, title, image } of answer.products.map(asObject)) {
        const name = asText(title)
        const picture = httpsUrl(image)
        if (!name || !GOG_ID.test(String(id))) continue
        games.push({ id: `gog:${id}`, store: 'gog', storeGameId: String(id), title: name, access: 'owned', ...(picture && { heroUrl: `${picture}_1600.jpg` }) })
      }
    }
    const times = await gogTimes(ask, accountName)
    return { accountName, games: once(games.map((game) => ({ ...game, ...times.get(game.storeGameId) }))) }
  }
}

const battlenet: StoreSite = {
  store: 'battlenet',
  name: 'Battle.net',
  signInUrl: 'https://account.battle.net/',
  cookieDomains: ['battle.net', 'blizzard.com'],
  mayBeDone: ({ hostname, pathname }) => hostname === 'account.battle.net' && (pathname === '/' || pathname.startsWith('/overview')),
  check: async (ask) => (asObject(await ask('https://account.battle.net/api/').catch(ignoreSignedOut)).authenticated === true ? {} : undefined),
  async fetchGames(ask) {
    // Renews the cookies.
    await ask('https://account.battle.net/oauth2/authorization/account-settings', { visit: true })
    if (asObject(await ask('https://account.battle.net/api/')).authenticated !== true) throw new SignedOut()
    const { gameAccounts } = asObject(await ask('https://account.battle.net/api/games-and-subs'))
    if (!Array.isArray(gameAccounts)) throw new Error('Battle.net returned no game list.')
    const games = gameAccounts.map(asObject).flatMap(({ titleId, localizedGameName }): LibraryGame[] => {
      const number = asCount(titleId)
      const known = number === undefined ? undefined : battleNetTitle(number)
      const title = known?.name ?? asText(localizedGameName)
      const id = known?.code ?? String(number)
      return number === undefined || !title ? [] : [{ id: `battlenet:${id}`, store: 'battlenet', storeGameId: id, title, access: 'owned' }]
    })
    return { games: once(games) }
  }
}

const EA_DONE = 'https://www.ea.com/static-pages/auth.html'
const EA_SIGN_IN = 'https://accounts.ea.com/connect/auth?'
const EA_GAMES = `query($next: String) { me { player { displayName } ownedGameProducts(locale: "DEFAULT" entitlementEnabled: true storefronts: [EA] type: [DIGITAL_FULL_GAME, PACKAGED_FULL_GAME] platforms: [PC] paging: { limit: 100, next: $next }) { next items { originOfferId product { gameSlug baseItem { title gameType keyArt { largestImage { path } } packArt { largestImage { path } } } } } } } }`

/** A pass for about an hour. It is asked for again each time and never saved. */
async function eaToken(ask: Ask): Promise<string | undefined> {
  const query = new URLSearchParams({ client_id: 'ORIGIN_JS_SDK', response_type: 'token', redirect_uri: 'nucleus:rest', prompt: 'none' })
  return asText(asObject(await ask(`${EA_SIGN_IN}${query}`)).access_token)
}

const ea: StoreSite = {
  store: 'ea',
  name: 'EA',
  signInUrl: `${EA_SIGN_IN}${new URLSearchParams({ client_id: 'DX_DROP_JS_WEB_APP', response_type: 'token', redirect_uri: EA_DONE })}`,
  cookieDomains: ['ea.com'],
  mayBeDone: ({ origin, pathname }) => `${origin}${pathname}` === EA_DONE,
  check: async (ask) => ((await eaToken(ask)) ? {} : undefined),
  async fetchGames(ask) {
    const token = await eaToken(ask)
    if (!token) throw new SignedOut()
    const games: LibraryGame[] = []
    let accountName: string | undefined
    let next: string | undefined
    for (let page = 1; page <= MOST_PAGES; page++) {
      const answer = asObject(await ask('https://service-aggregation-layer.juno.ea.com/graphql', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ query: EA_GAMES, variables: { next } })
      }))
      const me = asObject(asObject(answer.data).me)
      const owned = asObject(me.ownedGameProducts)
      if (!Array.isArray(owned.items)) throw new Error('EA returned no game list.')
      accountName ??= asText(asObject(me.player).displayName)
      for (const { originOfferId, product } of owned.items.map(asObject)) {
        const { title, gameType, keyArt, packArt } = asObject(asObject(product).baseItem)
        const id = asText(originOfferId)
        const name = asText(title)?.replace(/[™®©]/g, '').trim()
        if (!id || !EA_OFFER.test(id) || !name || gameType !== 'BASE_GAME') continue
        const picture = (art: unknown): string | undefined => httpsUrl(asObject(asObject(art).largestImage).path)
        const coverUrl = picture(packArt)
        const heroUrl = picture(keyArt)
        games.push({ id: `ea:${id}`, store: 'ea', storeGameId: id, title: name, access: 'owned', ...(coverUrl && { coverUrl }), ...(heroUrl && { heroUrl }) })
      }
      next = asText(owned.next)
      if (!next) break
    }
    // Other editions of a game are the same game to its owner.
    return { accountName, games: [...new Map([...games].reverse().map((game) => [game.title.toLowerCase(), game])).values()].reverse() }
  }
}

/** Ubisoft's own numbers for its account website. */
const UBISOFT_APP = '82b650c0-6cb3-40c0-9f41-25a53b62b206'
const UBISOFT_GENOME = '42d07c95-9914-4450-8b38-267c4e462b21'
const UBISOFT_SITE = 'https://connect.ubisoft.com'
const UBISOFT_API = 'https://public-ubiservices.ubi.com'
const UBISOFT_GAMES = `query AllGames { viewer { id ownedGames: games(filterBy: { isOwned: true }) { totalCount nodes { id spaceId name coverUrl backgroundUrl viewer { meta { id ownedPlatformGroups { id name type } } } } } } }`

const parsed = (text: string | undefined): Record<string, unknown> => {
  try {
    return asObject(JSON.parse(text ?? ''))
  } catch {
    return {}
  }
}

/** The ticket lasts a few hours. After that, only "Remember me" gives a new one. */
async function ubisoftTicket(ask: Ask, { values = {} }: SignedIn): Promise<{ ticket: string; sessionId: string; rememberMe?: string; accountName?: string }> {
  const renew = async (method: 'PUT' | 'POST', authorization: string) => {
    const answer = asObject(await ask(`${UBISOFT_API}/v3/profiles/sessions`, {
      method,
      headers: { 'content-type': 'application/json', authorization, 'Ubi-AppId': UBISOFT_APP, origin: UBISOFT_SITE, referer: `${UBISOFT_SITE}/` },
      ...(method === 'POST' && { body: JSON.stringify({ rememberMe: true }) })
    }))
    const ticket = asText(answer.ticket)
    const sessionId = asText(answer.sessionId)
    if (!ticket || !sessionId) throw new SignedOut()
    return { ticket, sessionId, rememberMe: asText(answer.rememberMeTicket) ?? values.rememberMe, accountName: asText(answer.nameOnPlatform) }
  }
  try {
    if (!values.ticket) throw new SignedOut()
    return await renew('PUT', `Ubi_v1 t=${values.ticket}`)
  } catch (error) {
    if (!(error instanceof SignedOut) || !values.rememberMe) throw error
    return renew('POST', `rm_v1 t=${values.rememberMe}`)
  }
}

const ubisoft: StoreSite = {
  store: 'ubisoft',
  name: 'Ubisoft',
  signInUrl: `${UBISOFT_SITE}/login?${new URLSearchParams({ appId: UBISOFT_APP, genomeId: UBISOFT_GENOME, lang: 'en-US', nextUrl: `${UBISOFT_SITE}/ready` })}`,
  // Its sign-in is in the page's own storage.
  cookieDomains: [],
  mayBeDone: ({ origin, pathname }) => origin === UBISOFT_SITE && pathname.startsWith('/ready'),
  async check(_ask, read) {
    const page = await read(['PRODloginData', 'PRODrememberMe', 'PRODlastProfile'])
    const all = { ...parsed(page.PRODlastProfile), ...parsed(page.PRODrememberMe), ...parsed(page.PRODloginData) }
    const ticket = asText(all.ticket)
    if (!ticket) return undefined
    const rememberMe = asText(all.rememberMeTicket)
    return { accountName: asText(all.nameOnPlatform), values: { ticket, ...(rememberMe && { rememberMe }) } }
  },
  async fetchGames(ask, saved) {
    const { ticket, sessionId, rememberMe, accountName } = await ubisoftTicket(ask, saved)
    const answer = asObject(await ask(`${UBISOFT_API}/v1/profiles/me/uplay/graphql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Ubi_v1 t=${ticket}`, 'Ubi-AppId': UBISOFT_APP, 'Ubi-SessionId': sessionId },
      body: JSON.stringify({ operationName: 'AllGames', variables: {}, query: UBISOFT_GAMES })
    }))
    const { nodes } = asObject(asObject(asObject(answer.data).viewer).ownedGames)
    if (!Array.isArray(nodes)) throw new Error('Ubisoft returned no game list.')
    const games = nodes.map(asObject).flatMap(({ name, coverUrl, backgroundUrl, viewer }): LibraryGame[] => {
      const groups = asArray(asObject(asObject(viewer).meta).ownedPlatformGroups).flat().map(asObject)
      const title = asText(name)?.replace(/[™®©]/g, '').trim()
      const id = title && ubisoftId(title)
      if (!title || !id || (groups.length > 0 && !groups.some(({ type }) => type === 'PC'))) return []
      const cover = httpsUrl(coverUrl)
      const hero = httpsUrl(backgroundUrl)
      return [{ id: `ubisoft:${id}`, store: 'ubisoft', storeGameId: id, title, access: 'owned', ...(cover && { coverUrl: cover }), ...(hero && { heroUrl: hero }) }]
    })
    return { games: once(games), accountName, values: { ticket, ...(rememberMe && { rememberMe }) } }
  }
}

function ignoreSignedOut(error: unknown): undefined {
  if (!(error instanceof SignedOut)) throw error
}

export const STORE_SITES: Record<AccountStore, StoreSite> = { gog, ubisoft, ea, battlenet }
