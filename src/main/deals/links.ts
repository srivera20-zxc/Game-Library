import { isDealId, isGameNumber, isPageName, type DealLink } from '../../shared/deals'

/** The only addresses that the deals pages can open. undefined for anything that does not fit. */
export function linkAddress(link: DealLink): string | undefined {
  switch (link.to) {
    case 'deal':
      return isDealId(link.id) ? `https://www.cheapshark.com/redirect?dealID=${encodeURIComponent(link.id)}` : undefined
    case 'giveaway':
      return isPageName(link.page) ? `https://www.gamerpower.com/open/${link.page}` : undefined
    case 'steam':
      return isGameNumber(link.appId) ? `https://store.steampowered.com/app/${link.appId}/` : undefined
    case 'cheapshark':
      return 'https://www.cheapshark.com/'
    case 'gamerpower':
      return 'https://www.gamerpower.com/'
    case 'gamepass':
      return 'https://www.xbox.com/xbox-game-pass/pc-game-pass'
    case 'rates':
      return 'https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html'
    case 'itad':
      return 'https://isthereanydeal.com/'
    case 'itadKeys':
      return 'https://isthereanydeal.com/apps/my/'
    default:
      return undefined
  }
}
