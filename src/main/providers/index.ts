import type { AccountStore, LibraryGame, Provider } from '../../shared/types'
import { createBattleNetProvider } from './battlenet'
import { createEaProvider } from './ea'
import { createEpicProvider } from './epic'
import type { SizeCache } from './folder-size'
import { createGogProvider } from './gog'
import { createProgramList } from './programs'
import { createSteamProvider } from './steam'
import { realSystem } from './system'
import { createUbisoftProvider } from './ubisoft'
import { createXboxProvider, type CatalogueCache } from './xbox'

export interface ProviderOptions {
  /** The GetOwnedGames response, or null when there is no Steam key. */
  fetchSteamGames(): Promise<unknown>
  /** The games of an account, or null when the user has not signed in there. */
  fetchAccountGames(store: AccountStore): Promise<LibraryGame[] | null>
  gamePass: CatalogueCache
  sizes: SizeCache
  /** Called when Xbox install sizes are ready, so a rescan would show them. */
  onSizes(): void
  /** A game is open that this app counts the time of. */
  gameOpen(): boolean
  /** Called when an Xbox scan that had to wait can run. */
  onReady(): void
}

export function createProviders({ fetchSteamGames, fetchAccountGames, gamePass, sizes, onSizes, gameOpen, onReady }: ProviderOptions): Provider[] {
  const programs = createProgramList(realSystem.run)
  return [
    createSteamProvider({ fetchOwnedGames: fetchSteamGames }),
    createEpicProvider(),
    createXboxProvider({ cache: gamePass, sizes, onSizes, gameOpen, onReady }),
    createGogProvider({ fetchOwned: () => fetchAccountGames('gog') }),
    createUbisoftProvider({ fetchOwned: () => fetchAccountGames('ubisoft') }),
    createEaProvider({ programs, fetchOwned: () => fetchAccountGames('ea') }),
    createBattleNetProvider({ programs, fetchOwned: () => fetchAccountGames('battlenet') })
  ]
}
