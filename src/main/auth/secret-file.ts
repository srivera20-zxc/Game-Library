import { readFile, rm } from 'node:fs/promises'
import { isMissing } from '../providers/system'
import { writeAtomically } from '../store'

/** Windows' own encryption, through Electron's safeStorage. */
export interface Cipher {
  isAvailable(): Promise<boolean>
  encrypt(text: string): Promise<Uint8Array>
  decrypt(data: Uint8Array): Promise<string>
}

/** The secret was replaced or removed while a request was still using it. */
export class SecretChanged extends Error {
  constructor() {
    super('The sign-in changed during the sync.')
  }
}

/**
 * One secret, encrypted on disk. Never written as plain text.
 * Every change raises `version`, so work that began earlier cannot bring back a secret that was removed.
 */
export class SecretFile<T> {
  version = 0
  private value: T | 'unreadable' | undefined
  private loading?: Promise<void>
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly path: string,
    private readonly cipher: Cipher,
    private readonly parse: (raw: unknown) => T | undefined,
    /** Plain name for the user. */
    private readonly label = 'key'
  ) {}

  /** undefined when there is none, and 'unreadable' when it cannot be decrypted, for example on another PC. */
  async read(): Promise<T | 'unreadable' | undefined> {
    this.loading ??= this.load().catch((error: unknown) => {
      this.loading = undefined
      throw error
    })
    await this.loading
    return this.value
  }

  /** Changes memory at once. A failed write rejects. */
  async save(value: T, since: number): Promise<void> {
    if (this.version !== since) throw new SecretChanged()
    this.version++
    this.value = value
    this.loading = Promise.resolve()
    await this.write()
  }

  async assertCanEncrypt(): Promise<void> {
    if (!(await this.cipher.isAvailable())) {
      throw new Error(`Windows cannot encrypt your ${this.label} right now, so it was not saved.`)
    }
  }

  async delete(): Promise<void> {
    this.version++
    this.value = undefined
    this.loading = Promise.resolve()
    await this.enqueue(async () => {
      await rm(this.path, { force: true, maxRetries: 5, retryDelay: 50 })
      await rm(`${this.path}.tmp`, { force: true, maxRetries: 5, retryDelay: 50 })
    })
  }

  async flush(): Promise<void> {
    await this.queue
  }

  private async load(): Promise<void> {
    const { version } = this
    let data: Uint8Array
    try {
      data = await readFile(this.path)
    } catch (error) {
      if (isMissing(error)) return
      throw new Error(`The saved ${this.label} could not be read.`)
    }
    let value: T | 'unreadable'
    try {
      value = this.parse(JSON.parse(await this.cipher.decrypt(data))) ?? 'unreadable'
    } catch {
      value = 'unreadable'
    }
    if (this.version === version) this.value = value
  }

  private write(): Promise<void> {
    const { version } = this
    const text = JSON.stringify(this.value)
    return this.enqueue(async () => {
      if (this.version !== version) return
      await this.assertCanEncrypt()
      try {
        await writeAtomically(this.path, await this.cipher.encrypt(text))
      } catch {
        throw new Error(`Your ${this.label} could not be saved on this PC.`)
      }
    })
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const done = this.queue.then(work)
    this.queue = done.catch(() => undefined)
    return done
  }
}
