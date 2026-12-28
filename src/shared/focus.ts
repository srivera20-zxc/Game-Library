/** An app that stays visible in focus mode. `file`: its program in small letters, without the folder, because that changes with updates of some apps. */
export interface FocusApp {
  file: string
  name: string
}

export const MAX_FOCUS_APPS = 20

/** Leaves out what is not valid, and seconds of the same app. */
export function parseFocusApps(value: unknown, most = MAX_FOCUS_APPS): FocusApp[] {
  if (!Array.isArray(value)) return []
  const apps = new Map<string, FocusApp>()
  for (const one of value as unknown[]) {
    const { file, name } = (typeof one === 'object' && one !== null ? one : {}) as Record<string, unknown>
    if (typeof file !== 'string' || !/^[^\\/:*?"<>|\x00-\x1f]{1,120}\.exe$/i.test(file)) continue
    const clean = typeof name === 'string' ? name.replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 80) : ''
    apps.set(file.toLowerCase(), { file: file.toLowerCase(), name: clean || file.replace(/\.exe$/i, '') })
  }
  return [...apps.values()].slice(0, most)
}
