import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { callChannel, SNAPSHOT_CHANNEL } from '../main/channels'
import type { LibraryApi, LibrarySnapshot } from '../shared/types'

type CallMethod = Exclude<keyof LibraryApi, 'onSnapshot'>

const call =
  <M extends CallMethod>(method: M) =>
  (...args: Parameters<LibraryApi[M]>): ReturnType<LibraryApi[M]> =>
    ipcRenderer.invoke(callChannel(method), ...args) as ReturnType<LibraryApi[M]>

const api: LibraryApi = {
  getSnapshot: call('getSnapshot'),
  sync: call('sync'),
  pickGame: call('pickGame'),
  findClip: call('findClip'),
  findOnSteam: call('findOnSteam'),
  addGame: call('addGame'),
  editAddedGame: call('editAddedGame'),
  locateAddedGame: call('locateAddedGame'),
  removeAddedGame: call('removeAddedGame'),
  updateGames: call('updateGames'),
  createCollection: call('createCollection'),
  updateCollection: call('updateCollection'),
  deleteCollection: call('deleteCollection'),
  checkHdr: call('checkHdr'),
  answerHdr: call('answerHdr'),
  turnHdrBackOn: call('turnHdrBackOn'),
  updateSettings: call('updateSettings'),
  clearPlaytime: call('clearPlaytime'),
  setStartWithWindows: call('setStartWithWindows'),
  runAction: call('runAction'),
  closeGame: call('closeGame'),
  showOverlay: call('showOverlay'),
  previewOverlay: call('previewOverlay'),
  changeOverlayPreview: call('changeOverlayPreview'),
  listOpenApps: call('listOpenApps'),
  checkOverlaySources: call('checkOverlaySources'),
  fixOverlaySource: call('fixOverlaySource'),
  answerOverlayGame: call('answerOverlayGame'),
  checkForUpdate: call('checkForUpdate'),
  installUpdate: call('installUpdate'),
  openDlssManager: call('openDlssManager'),
  openSteamKeyPage: call('openSteamKeyPage'),
  setSteamApiKey: call('setSteamApiKey'),
  disconnectSteam: call('disconnectSteam'),
  connectStore: call('connectStore'),
  disconnectStore: call('disconnectStore'),
  findDeals: call('findDeals'),
  findFreeGames: call('findFreeGames'),
  findPrices: call('findPrices'),
  comparePrices: call('comparePrices'),
  findHistory: call('findHistory'),
  setPriceKey: call('setPriceKey'),
  removePriceKey: call('removePriceKey'),
  clearSeenPrices: call('clearSeenPrices'),
  openDealLink: call('openDealLink'),
  changeWishlist: call('changeWishlist'),
  refreshWishlist: call('refreshWishlist'),
  importSteamWishlist: call('importSteamWishlist'),
  checkStorage: call('checkStorage'),
  measureStorage: call('measureStorage'),
  findLeftovers: call('findLeftovers'),
  openLeftover: call('openLeftover'),
  removeLeftovers: call('removeLeftovers'),
  openMover: call('openMover'),
  checkMods: call('checkMods'),
  pickMod: call('pickMod'),
  planMod: call('planMod'),
  addMod: call('addMod'),
  dropMod: call('dropMod'),
  changeMods: call('changeMods'),
  openModLink: call('openModLink'),
  checkSaves: call('checkSaves'),
  backUpSaves: call('backUpSaves'),
  stopSaves: call('stopSaves'),
  changeSaves: call('changeSaves'),
  pickSavePlace: call('pickSavePlace'),
  pickSavesFolder: call('pickSavesFolder'),
  addBackupFile: call('addBackupFile'),
  removeBackups: call('removeBackups'),
  readBackup: call('readBackup'),
  planRestore: call('planRestore'),
  pickRestorePlace: call('pickRestorePlace'),
  restoreSaves: call('restoreSaves'),
  openSavesLink: call('openSavesLink'),
  checkEmulators: call('checkEmulators'),
  pickForEmulators: call('pickForEmulators'),
  addForEmulators: call('addForEmulators'),
  changeEmulators: call('changeEmulators'),
  openEmulatorLink: call('openEmulatorLink'),
  checkAutomations: call('checkAutomations'),
  pickAutomationFile: call('pickAutomationFile'),
  pickAutomationFolder: call('pickAutomationFolder'),
  saveAutomation: call('saveAutomation'),
  changeAutomations: call('changeAutomations'),
  testAutomation: call('testAutomation'),
  answerAutomation: call('answerAutomation'),
  findSaves: call('findSaves'),
  playDisc: call('playDisc'),
  onSnapshot(listener) {
    // The event object is kept back because it exposes ipcRenderer.
    const forward = (_event: IpcRendererEvent, snapshot: LibrarySnapshot): void => listener(snapshot)
    ipcRenderer.on(SNAPSHOT_CHANNEL, forward)
    return () => void ipcRenderer.removeListener(SNAPSHOT_CHANNEL, forward)
  }
}

contextBridge.exposeInMainWorld('library', api)
