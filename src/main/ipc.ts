import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { LibraryApi, Result } from '../shared/types'
import { callChannel, SNAPSHOT_CHANNEL } from './channels'
import { describeError } from './errors'
import {
  InvalidInput,
  readAction,
  readCollection,
  readCollectionName,
  readGameId,
  readGameIds,
  readBoolean,
  readSettingsPatch,
  readSteamApiKey,
  readStore,
  readUserDataChange
} from './input'
import { readSourceFix } from './overlay/setup'

/** Lets one window, and only its own top-level page, use the library. */
export function registerIpc(library: LibraryApi, contents: WebContents, isAppUrl: (url: string) => boolean): void {
  const assertTrusted = (event: IpcMainInvokeEvent): void => {
    const frame = event.senderFrame
    if (event.sender !== contents || !frame || frame !== contents.mainFrame || !isAppUrl(frame.url)) {
      throw new Error('Request refused.')
    }
  }

  const handle = (method: keyof LibraryApi, run: (...args: unknown[]) => Promise<Result>): void => {
    ipcMain.handle(callChannel(method), async (event, ...args: unknown[]): Promise<Result> => {
      assertTrusted(event)
      try {
        return await run(...args)
      } catch (error) {
        if (error instanceof InvalidInput) return { ok: false, error: error.message }
        console.error(`${method} failed: ${describeError(error)}`)
        return { ok: false, error: 'Something went wrong. Try again.' }
      }
    })
  }

  ipcMain.handle(callChannel('getSnapshot'), (event) => {
    assertTrusted(event)
    return library.getSnapshot()
  })
  handle('sync', async (store) => library.sync(store === undefined ? undefined : readStore(store)))
  handle('updateGames', async (ids, change) => library.updateGames(readGameIds(ids), readUserDataChange(change)))
  handle('createCollection', async (collection) => library.createCollection(readCollection(collection)))
  handle('updateCollection', async (name, collection) =>
    library.updateCollection(readCollectionName(name), readCollection(collection))
  )
  handle('deleteCollection', async (name) => library.deleteCollection(readCollectionName(name)))
  handle('checkHdr', async () => library.checkHdr())
  handle('updateSettings', async (patch) => library.updateSettings(readSettingsPatch(patch)))
  handle('clearPlaytime', async () => library.clearPlaytime())
  handle('setStartWithWindows', async (on) => library.setStartWithWindows(readBoolean(on)))
  handle('runAction', async (id, action) => library.runAction(readGameId(id), readAction(action)))
  handle('showOverlay', async (on) => library.showOverlay(readBoolean(on)))
  handle('previewOverlay', async (on) => library.previewOverlay(readBoolean(on)))
  ipcMain.handle(callChannel('checkOverlaySources'), async (event) => {
    assertTrusted(event)
    return library.checkOverlaySources().catch((error: unknown) => {
      console.error(`checkOverlaySources failed: ${describeError(error)}`)
      return undefined
    })
  })
  handle('fixOverlaySource', async (fix) => library.fixOverlaySource(readSourceFix(fix)))
  handle('checkForUpdate', async () => library.checkForUpdate())
  handle('installUpdate', async () => library.installUpdate())
  handle('openDlssManager', async () => library.openDlssManager())
  handle('openSteamKeyPage', async () => library.openSteamKeyPage())
  handle('setSteamApiKey', async (key) => library.setSteamApiKey(readSteamApiKey(key)))
  handle('disconnectSteam', async () => library.disconnectSteam())

  const unsubscribe = library.onSnapshot((snapshot) => {
    if (!contents.isDestroyed()) contents.send(SNAPSHOT_CHANNEL, snapshot)
  })
  contents.once('destroyed', unsubscribe)
}
