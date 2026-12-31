import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { safeStorage, type BrowserWindow } from 'electron'
import type { AccountStore } from '../../shared/types'
import { ACCOUNT_STORES } from '../ids'
import { parsePriceKey, type PriceKey } from '../deals/itad'
import { parseNexusKey, type NexusKey } from '../nexus/key'
import { realSystem } from '../providers/system'
import { SecretFile, type Cipher } from './secret-file'
import { parseSavedSteam, SteamAccount } from './steam'
import { parseSavedSignIn, StoreAccount } from './store-account'
import { createStoreBrowser } from './store-browser'
import { STORE_SITES } from './store-sites'

const windowsCipher: Cipher = {
  isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
  encrypt: (text) => safeStorage.encryptStringAsync(text),
  decrypt: async (data) => (await safeStorage.decryptStringAsync(Buffer.from(data))).result
}

/** Call after the app is ready. `directory` holds the encrypted key. */
export function createSteamAccount(directory: string): SteamAccount {
  // Earlier versions kept an Epic sign-in here. Nothing uses it now, and it should not be left behind.
  void rm(join(directory, 'sign-in-epic.bin'), { force: true }).catch(() => undefined)
  return new SteamAccount({
    file: new SecretFile(join(directory, 'sign-in-steam.bin'), windowsCipher, parseSavedSteam),
    system: realSystem
  })
}

/** The user's own key for the price history of IsThereAnyDeal. */
export const openPriceKey = (directory: string): SecretFile<PriceKey> => new SecretFile(join(directory, 'sign-in-itad.bin'), windowsCipher, parsePriceKey, 'IsThereAnyDeal key')

/** The user's own key for Nexus Mods. */
export const openNexusKey = (directory: string): SecretFile<NexusKey> => new SecretFile(join(directory, 'sign-in-nexus.bin'), windowsCipher, parseNexusKey, 'Nexus Mods key')

/** `parent`: the window that a sign-in window belongs to. */
export function createStoreAccounts(directory: string, parent: () => BrowserWindow | undefined): Record<AccountStore, StoreAccount> {
  const browser = createStoreBrowser(parent)
  return Object.fromEntries(
    ACCOUNT_STORES.map((store) => [
      store,
      new StoreAccount({ site: STORE_SITES[store], browser, file: new SecretFile(join(directory, `sign-in-${store}.bin`), windowsCipher, parseSavedSignIn, 'sign-in') })
    ])
  ) as Record<AccountStore, StoreAccount>
}
