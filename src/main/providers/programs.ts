import type { Run } from './system'

/** One entry of Windows' list of installed programs. */
export interface Program {
  /** The name of its key, for example `World of Warcraft`. */
  key: string
  /** Letters outside the old Windows alphabet, such as ™, can be wrong here. */
  name: string
  location: string
  uninstall: string
  sizeBytes?: number
}

const ROOTS = ['HKLM\\SOFTWARE\\WOW6432Node', 'HKLM\\SOFTWARE'].map((root) => `${root}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`)

/** Everything below a key, as reg.exe prints it. A missing key gives an empty text. */
export async function readKeys(run: Run, key: string): Promise<{ key: string; values: Map<string, string> }[]> {
  let output: string
  try {
    output = await run('reg.exe', ['query', key, '/s'])
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return []
    throw new Error('The Windows registry could not be read.')
  }
  return output.split(/\r?\n(?=HKEY_)/).flatMap((block) => {
    const [name = '', ...lines] = block.trim().split(/\r?\n/)
    if (!name.startsWith('HKEY_')) return []
    const values = lines.flatMap((line): [string, string][] => {
      const [, label, value] = /^ {4}(.+?) {4}REG_\w+(?: {4}(.*))?$/.exec(line.trimEnd()) ?? []
      return label && value ? [[label, value]] : []
    })
    return [{ key: name.split('\\').at(-1)!, values: new Map(values) }]
  })
}

/** Several stores read the same list, and it takes a second, so one answer serves requests at the same time. */
export function createProgramList(run: Run): () => Promise<Program[]> {
  let asked: Promise<Program[]> | undefined
  return () =>
    (asked ??= Promise.all(ROOTS.map((root) => readKeys(run, root)))
      .then((keys) =>
        keys.flat().flatMap(({ key, values }): Program[] => {
          const location = values.get('InstallLocation')?.replace(/^"|"$/g, '')
          const uninstall = values.get('UninstallString')
          const kilobytes = Number(values.get('EstimatedSize') ?? 0)
          return location && uninstall ? [{ key, name: values.get('DisplayName') ?? key, location, uninstall, ...(kilobytes > 0 && { sizeBytes: kilobytes * 1024 }) }] : []
        })
      )
      .finally(() => (asked = undefined)))
}
