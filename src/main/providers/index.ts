import type { Provider } from '../../shared/types'
import { createEpicProvider } from './epic'
import type { SizeCache } from './folder-size'
import { createSteamProvider } from './steam'
import { createXboxProvider, type CatalogueCache } from './xbox'

export interface ProviderOptions {
  /** The GetOwnedGames response, or null when there is no Steam key. */
  fetchSteamGames(): Promise<unknown>
  gamePass: CatalogueCache
  sizes: SizeCache
  /** Called when Xbox install sizes are ready, so a rescan would show them. */
  onSizes(): void
  /** Called when an Xbox scan that had to wait can run. */
  onReady(): void
}

export function createProviders({ fetchSteamGames, gamePass, sizes, onSizes, onReady }: ProviderOptions): Provider[] {
  return [
    createSteamProvider({ fetchOwnedGames: fetchSteamGames }),
    createEpicProvider(),
    createXboxProvider({ cache: gamePass, sizes, onSizes, onReady })
  ]
}
