import { realpathSync, watch } from 'node:fs'
import type { Provider, SyncedStore } from '../shared/types'

const QUIET_MS = 1_500
/** Launchers write constantly during a download, so do not wait for silence forever. */
const MAX_WAIT_MS = 10_000

interface Closable {
  close(): void
}

/** Throws if the path does not exist. */
export type WatchPath = (path: string, onChange: () => void, onGone: () => void) => Closable

/** Takes files too. Folders are not watched deeply, because some also hold other stores' games. */
export const watchPath: WatchPath = (path, onChange, onGone) => {
  // Windows ends the whole app when a folder is watched by its short name, such as C:\PROGRA~1.
  const watcher = watch(realpathSync.native(path), { persistent: false, recursive: false }, onChange)
  // For example when a folder is deleted or a drive is removed.
  watcher.on('error', onGone)
  return watcher
}

/** Watches launcher files and asks for a rescan once they settle. */
export class LauncherWatcher {
  private readonly watched = new Map<SyncedStore, Map<string, Closable>>()
  private readonly pending = new Map<SyncedStore, { timer: NodeJS.Timeout; since: number }>()
  private closed = false

  constructor(
    private readonly onSettled: (store: SyncedStore) => void,
    private readonly open: WatchPath = watchPath
  ) {}

  /** Call again at any time to pick up paths that have appeared or moved. */
  async refresh(provider: Provider): Promise<void> {
    let paths: string[]
    try {
      paths = await provider.watchPaths()
    } catch {
      return
    }
    if (this.closed) return
    const current = this.watched.get(provider.store) ?? new Map<string, Closable>()
    this.watched.set(provider.store, current)
    for (const [path, handle] of current) {
      if (paths.includes(path)) continue
      handle.close()
      current.delete(path)
    }
    for (const path of paths) {
      if (current.has(path)) continue
      try {
        const handle = this.open(
          path,
          () => this.changed(provider.store),
          () => {
            handle.close()
            if (current.get(path) === handle) current.delete(path)
            this.changed(provider.store)
          }
        )
        current.set(path, handle)
      } catch {
        // Missing for now. The next refresh tries again.
      }
    }
  }

  close(): void {
    this.closed = true
    for (const { timer } of this.pending.values()) clearTimeout(timer)
    this.pending.clear()
    for (const handles of this.watched.values()) for (const handle of handles.values()) handle.close()
    this.watched.clear()
  }

  private changed(store: SyncedStore): void {
    if (this.closed) return
    const waiting = this.pending.get(store)
    if (waiting) clearTimeout(waiting.timer)
    const since = waiting?.since ?? Date.now()
    const delay = Math.max(0, Math.min(QUIET_MS, since + MAX_WAIT_MS - Date.now()))
    const timer = setTimeout(() => {
      this.pending.delete(store)
      this.onSettled(store)
    }, delay)
    this.pending.set(store, { timer, since })
  }
}
