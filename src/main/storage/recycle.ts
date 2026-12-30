import { readRegistry, type Run } from '../providers/system'

export interface RecycleBin {
  /** How much the bin of this drive can hold, in bytes. 0: it keeps nothing. undefined: Windows did not say. */
  room(letter: string): Promise<number | undefined>
  /** Rejects when Windows did not take it. */
  put(path: string): Promise<void>
}

const EXPLORER = 'Software\\Microsoft\\Windows\\CurrentVersion'

/**
 * Windows deletes for good what does not fit in the bin, and the oldest things in it to make room.
 * So the app has to know the limit before it asks. `trash` is Electron's shell.trashItem.
 */
export function createRecycleBin(run: Run, trash: (path: string) => Promise<void>): RecycleBin {
  const read = (key: string, name: string): Promise<string | undefined> => readRegistry(run, key, name).catch(() => undefined)
  return {
    async room(letter) {
      const policy = await Promise.all(['HKCU', 'HKLM'].map((hive) => read(`${hive}\\${EXPLORER}\\Policies\\Explorer`, 'NoRecycleFiles')))
      if (policy.some((value) => Number(value) === 1)) return 0
      const volume = /Volume(\{[0-9a-f-]{36}\})/i.exec(await run('mountvol.exe', [`${letter}:\\`, '/L']).catch(() => ''))?.[1]
      if (!volume) return undefined
      const key = `HKCU\\${EXPLORER}\\Explorer\\BitBucket\\Volume\\${volume}`
      const [off, megabytes] = [await read(key, 'NukeOnDelete'), await read(key, 'MaxCapacity')]
      if (Number(off) === 1) return 0
      return megabytes === undefined || Number.isNaN(Number(megabytes)) ? undefined : Number(megabytes) * 1024 * 1024
    },
    put: trash
  }
}
