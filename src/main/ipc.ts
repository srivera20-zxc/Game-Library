import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { Found } from '../shared/deals'
import type { AddResult, LibraryApi, PickResult, Result, SearchResult } from '../shared/types'
import { callChannel, SNAPSHOT_CHANNEL } from './channels'
import { describeError } from './errors'
import {
  InvalidInput,
  readAccountStore,
  readAction,
  readCollection,
  readCollectionName,
  readDealLink,
  readDealQuery,
  readGameId,
  readGameIds,
  readGameNumbers,
  readLeftoverId,
  readLeftoverIds, readModPicks, readNexusChange, readNexusKey, readNexusLink, readNexusNumber, readNexusQuery, readCollectionQuery, readSlug, readPluginsChange, readPicturePath, readIfChanged, readModChange, readModId, readModLink, readModName, readModPlace,
  readBoolean,
  readSettingsPatch,
  readSteamApiKey,
  readStore,
  readAppId,
  readGameAnswer,
  readOverlayLook,
  readProgram,
  readTitle,
  readToken,
  readUserDataChange,
  readWishChange
} from './input'
import { readDisc, readEmulatorChange, readEmulatorLink, readPickedChoice, readPickKind } from './emulators/input'
import { readAutomationDraft, readAutomationId, readAutomationsChange, readRunAnswer, readSide } from './automations/input'
import { readSourceFix } from './overlay/setup'
import { readBackupIds, readExtras, readGames, readNote, readPart, readPlaceChoice, readSavesChange, readSavesLink, readTypedPath } from './saves/input'

/** Lets one window, and only its own top-level page, use the library. */
export function registerIpc(library: LibraryApi, contents: WebContents, isAppUrl: (url: string) => boolean): void {
  const assertTrusted = (event: IpcMainInvokeEvent): void => {
    const frame = event.senderFrame
    if (event.sender !== contents || !frame || frame !== contents.mainFrame || !isAppUrl(frame.url)) {
      throw new Error('Request refused.')
    }
  }

  const handle = (method: keyof LibraryApi, run: (...args: unknown[]) => Promise<Result | PickResult | SearchResult | AddResult | Found<unknown>>): void => {
    ipcMain.handle(callChannel(method), async (event, ...args: unknown[]) => {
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
  ipcMain.handle(callChannel('findClip'), async (event, id: unknown) => {
    assertTrusted(event)
    // A picture that does not move is no reason for a message.
    return library.findClip(readGameId(id)).catch(() => undefined)
  })
  handle('sync', async (store) => library.sync(store === undefined ? undefined : readStore(store)))
  handle('pickGame', async () => library.pickGame())
  handle('findOnSteam', async (title) => library.findOnSteam(readTitle(title)))
  handle('addGame', async (token, title, appId) => library.addGame(readToken(token), readTitle(title), readAppId(appId)))
  handle('editAddedGame', async (id, title, appId) => library.editAddedGame(readGameId(id), readTitle(title), readAppId(appId)))
  handle('locateAddedGame', async (id) => library.locateAddedGame(readGameId(id)))
  handle('removeAddedGame', async (id) => library.removeAddedGame(readGameId(id)))
  handle('updateGames', async (ids, change) => library.updateGames(readGameIds(ids), readUserDataChange(change)))
  handle('createCollection', async (collection) => library.createCollection(readCollection(collection)))
  handle('updateCollection', async (name, collection) =>
    library.updateCollection(readCollectionName(name), readCollection(collection))
  )
  handle('deleteCollection', async (name) => library.deleteCollection(readCollectionName(name)))
  handle('checkHdr', async () => library.checkHdr())
  handle('turnHdrBackOn', async () => library.turnHdrBackOn())
  handle('answerHdr', async (keep) => library.answerHdr(readBoolean(keep)))
  handle('switchHdr', async (on) => library.switchHdr(readBoolean(on)))
  handle('updateSettings', async (patch) => library.updateSettings(readSettingsPatch(patch)))
  handle('clearPlaytime', async () => library.clearPlaytime())
  handle('setStartWithWindows', async (on) => library.setStartWithWindows(readBoolean(on)))
  handle('runAction', async (id, action) => library.runAction(readGameId(id), readAction(action)))
  handle('closeGame', async (id, force) => library.closeGame(readGameId(id), readBoolean(force)))
  handle('showOverlay', async (on) => library.showOverlay(readBoolean(on)))
  handle('previewOverlay', async (look) => library.previewOverlay(look === undefined ? undefined : readOverlayLook(look)))
  handle('changeOverlayPreview', async (look) => library.changeOverlayPreview(readOverlayLook(look)))
  ipcMain.handle(callChannel('listOpenApps'), async (event) => {
    assertTrusted(event)
    return library.listOpenApps().catch((error: unknown) => {
      console.error(`listOpenApps failed: ${describeError(error)}`)
      return undefined
    })
  })
  ipcMain.handle(callChannel('checkOverlaySources'), async (event) => {
    assertTrusted(event)
    return library.checkOverlaySources().catch((error: unknown) => {
      console.error(`checkOverlaySources failed: ${describeError(error)}`)
      return undefined
    })
  })
  handle('fixOverlaySource', async (fix) => library.fixOverlaySource(readSourceFix(fix)))
  handle('answerOverlayGame', async (program, answer) => library.answerOverlayGame(readProgram(program), readGameAnswer(answer)))
  handle('checkForUpdate', async () => library.checkForUpdate())
  handle('installUpdate', async () => library.installUpdate())
  handle('openDlssManager', async () => library.openDlssManager())
  handle('openSteamKeyPage', async () => library.openSteamKeyPage())
  handle('setSteamApiKey', async (key) => library.setSteamApiKey(readSteamApiKey(key)))
  handle('disconnectSteam', async () => library.disconnectSteam())
  handle('connectStore', async (store) => library.connectStore(readAccountStore(store)))
  handle('disconnectStore', async (store) => library.disconnectStore(readAccountStore(store)))

  handle('findDeals', async (query) => library.findDeals(readDealQuery(query)))
  handle('findCandidates', async () => library.findCandidates())
  handle('findFreeGames', async () => library.findFreeGames())
  handle('findPrices', async (title) => library.findPrices(readTitle(title)))
  handle('comparePrices', async (game) => library.comparePrices(readGameNumbers(game)))
  handle('openDealLink', async (link) => library.openDealLink(readDealLink(link)))
  handle('changeWishlist', async (change) => library.changeWishlist(readWishChange(change)))
  handle('refreshWishlist', async () => library.refreshWishlist())
  handle('importSteamWishlist', async () => library.importSteamWishlist())
  handle('checkStorage', async () => library.checkStorage())
  handle('measureStorage', async (on) => library.measureStorage(readBoolean(on)))
  handle('findLeftovers', async () => library.findLeftovers())
  handle('openLeftover', async (id) => library.openLeftover(readLeftoverId(id)))
  handle('removeLeftovers', async (ids) => library.removeLeftovers(readLeftoverIds(ids)))
  handle('openMover', async (store) => library.openMover(readStore(store)))
  handle('checkMods', async (gameId) => library.checkMods(gameId === undefined ? undefined : readGameId(gameId)))
  handle('pickMod', async (gameId) => library.pickMod(readGameId(gameId)))
  handle('planMod', async (token, place, strip) => library.planMod(readModId(token), readModPlace(place), readBoolean(strip)))
  handle('addMod', async (token, place, strip, name, on) => library.addMod(readModId(token), readModId(place), readBoolean(strip), readModName(name), readBoolean(on)))
  handle('dropMod', async () => library.dropMod())
  handle('changeMods', async (gameId, change, ifChanged) => library.changeMods(readGameId(gameId), readModChange(change), readIfChanged(ifChanged)))
  handle('readOwnMod', async (gameId, id) => library.readOwnMod(readGameId(gameId), readModId(id)))
  handle('readModConflicts', async (gameId) => library.readModConflicts(readGameId(gameId)))
  handle('checkModHealth', async (gameId) => library.checkModHealth(readGameId(gameId)))
  handle('readPlugins', async (gameId) => library.readPlugins(readGameId(gameId)))
  handle('changePlugins', async (gameId, change) => library.changePlugins(readGameId(gameId), readPluginsChange(change)))
  handle('exportModSet', async (gameId, set) => library.exportModSet(readGameId(gameId), set === undefined ? undefined : readModId(set)))
  handle('importModSet', async (gameId) => library.importModSet(readGameId(gameId)))
  handle('findNexusCollections', async (gameId, query) => library.findNexusCollections(readGameId(gameId), readCollectionQuery(query)))
  handle('readNexusCollection', async (gameId, slug) => library.readNexusCollection(readGameId(gameId), readSlug(slug)))
  handle('openModLink', async (gameId, link) => library.openModLink(readGameId(gameId), readModLink(link)))
  handle('answerMod', async (token, picks) => library.answerMod(readModId(token), readModPicks(picks)))
  ipcMain.handle(callChannel('findModPicture'), async (event, token: unknown, path: unknown) => {
    assertTrusted(event)
    // The dialog works without its pictures.
    return library.findModPicture(readModId(token), readPicturePath(path)).catch(() => undefined)
  })
  handle('setNexusKey', async (key) => library.setNexusKey(readNexusKey(key)))
  handle('removeNexusKey', async () => library.removeNexusKey())
  handle('changeNexus', async (change) => library.changeNexus(readNexusChange(change)))
  handle('matchNexusGame', async (gameId) => library.matchNexusGame(readGameId(gameId)))
  handle('findNexusGames', async (title) => library.findNexusGames(readTitle(title)))
  handle('findNexusMods', async (gameId, query) => library.findNexusMods(readGameId(gameId), readNexusQuery(query)))
  handle('readNexusMod', async (gameId, modId) => library.readNexusMod(readGameId(gameId), readNexusNumber(modId)))
  handle('downloadNexus', async (gameId, modId, fileId, updates) => library.downloadNexus(readGameId(gameId), readNexusNumber(modId), readNexusNumber(fileId), updates === undefined ? undefined : readModId(updates)))
  handle('retryNexus', async (id) => library.retryNexus(readModId(id)))
  handle('pickNexus', async (id, choose) => library.pickNexus(readModId(id), readBoolean(choose)))
  handle('checkNexusUpdates', async (gameId, now) => library.checkNexusUpdates(readGameId(gameId), readBoolean(now)))
  handle('findNexusOrigins', async (gameId, id) => library.findNexusOrigins(readGameId(gameId), readModId(id)))
  handle('openNexusLink', async (link) => library.openNexusLink(readNexusLink(link)))
  handle('checkSaves', async (gameId) => library.checkSaves(gameId === undefined ? undefined : readGameId(gameId)))
  handle('backUpSaves', async (gameIds, note) => library.backUpSaves(readGames(gameIds), readNote(note)))
  handle('stopSaves', async () => library.stopSaves())
  handle('changeSaves', async (change) => library.changeSaves(readSavesChange(change)))
  handle('pickSavePlace', async (gameId, choice) => library.pickSavePlace(readGameId(gameId), readPlaceChoice(choice)))
  handle('pickSavesFolder', async (typed) => library.pickSavesFolder(readTypedPath(typed)))
  handle('addBackupFile', async () => library.addBackupFile())
  handle('removeBackups', async (ids) => library.removeBackups(readBackupIds(ids)))
  handle('readBackup', async (id) => library.readBackup(readModId(id)))
  handle('planRestore', async (id) => library.planRestore(readModId(id)))
  handle('pickRestorePlace', async (token, place, typed) => library.pickRestorePlace(readModId(token), readPart(place), readTypedPath(typed)))
  handle('restoreSaves', async (token, extras) => library.restoreSaves(readModId(token), readExtras(extras)))
  handle('openSavesLink', async (link) => library.openSavesLink(readSavesLink(link)))
  handle('checkEmulators', async (again) => library.checkEmulators(readBoolean(again)))
  handle('pickForEmulators', async (what, token) => library.pickForEmulators(readPickKind(what), token === undefined ? undefined : readModId(token)))
  handle('addForEmulators', async (token, choice) => library.addForEmulators(readModId(token), readPickedChoice(choice)))
  handle('changeEmulators', async (change) => library.changeEmulators(readEmulatorChange(change)))
  handle('openEmulatorLink', async (link) => library.openEmulatorLink(readEmulatorLink(link)))
  handle('checkAutomations', async () => library.checkAutomations())
  handle('pickAutomationFile', async () => library.pickAutomationFile())
  handle('pickAutomationFolder', async () => library.pickAutomationFolder())
  handle('saveAutomation', async (draft) => library.saveAutomation(readAutomationDraft(draft)))
  handle('changeAutomations', async (change) => library.changeAutomations(readAutomationsChange(change)))
  handle('testAutomation', async (id, side) => library.testAutomation(readAutomationId(id), readSide(side)))
  handle('answerAutomation', async (answer) => library.answerAutomation(readRunAnswer(answer)))
  handle('findSaves', async (gameId) => library.findSaves(readGameId(gameId)))
  handle('playDisc', async (gameId, disc) => library.playDisc(readGameId(gameId), readDisc(disc)))

  const unsubscribe = library.onSnapshot((snapshot) => {
    if (!contents.isDestroyed()) contents.send(SNAPSHOT_CHANNEL, snapshot)
  })
  contents.once('destroyed', unsubscribe)
}
