import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { System } from './system'

/** Creates a temporary folder with the given files and removes it after the test. */
export async function makeFiles(files: Record<string, string | Uint8Array>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'game-library-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

/** Offline by default: requests fail, and every registry value is missing. */
export function fakeSystem(overrides: Partial<System> = {}): System {
  return {
    fetch: async () => {
      throw new TypeError('offline')
    },
    run: async () => {
      throw Object.assign(new Error('not found'), { code: 1 })
    },
    sleep: async () => {},
    ...overrides
  }
}
