import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import { realSystem } from '../providers/system'
import { SecretFile, type Cipher } from './secret-file'
import { parseSavedSteam, SteamAccount } from './steam'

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
