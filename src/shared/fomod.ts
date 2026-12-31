/**
 * The choices of a mod with a FOMOD installer. The page and the main process both work out what they mean, with this same code,
 * so what the user sees is what is added. No script is ever run.
 */

export type OptionKind = 'Required' | 'Optional' | 'Recommended' | 'NotUsable' | 'CouldBeUsable'
export type GroupKind = 'SelectExactlyOne' | 'SelectAtMostOne' | 'SelectAtLeastOne' | 'SelectAll' | 'SelectAny'
export type FileState = 'Active' | 'Inactive' | 'Missing'

export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { flag: string; is: string }
  /** `file`: from the folder that the mod goes to. */
  | { file: string; state: FileState }
  /** A version of the game or of another program. The app cannot tell, so it counts as met. */
  | { version: string; of: 'game' | 'other' }

export interface FomodFile {
  /** Both from the folder that holds `fomod`, or from where the mod goes. */
  from: string
  to: string
  isFolder: boolean
  priority: number
  /** Also when its option is not chosen. */
  always?: true
  /** Also when its option is not chosen, as long as it could be. */
  ifUsable?: true
}

export interface FomodOption {
  name: string
  description: string
  /** A picture in the archive. */
  image?: string
  kind: OptionKind
  /** The first that fits decides in place of `kind`. */
  kinds: { when: Condition; kind: OptionKind }[]
  flags: { name: string; value: string }[]
  files: FomodFile[]
}
export interface FomodGroup {
  name: string
  kind: GroupKind
  options: FomodOption[]
}
export interface FomodStep {
  name: string
  when?: Condition
  groups: FomodGroup[]
}
export interface Fomod {
  name: string
  image?: string
  /** What has to be true before the mod can be used at all. */
  needs?: Condition
  required: FomodFile[]
  steps: FomodStep[]
  /** Added when the choices fit. */
  also: { when: Condition; files: FomodFile[] }[]
}

/** How files are that conditions ask for, by path in lower case. A missing one is missing. */
export type FileStates = Record<string, FileState>
/** The chosen options, by step and group. */
export type Picks = number[][][]
type Flags = ReadonlyMap<string, string>

export function isMet(condition: Condition | undefined, flags: Flags, files: FileStates): boolean {
  if (!condition) return true
  if ('all' in condition) return condition.all.every((one) => isMet(one, flags, files))
  if ('any' in condition) return condition.any.length === 0 || condition.any.some((one) => isMet(one, flags, files))
  if ('flag' in condition) return (flags.get(condition.flag) ?? '') === condition.is
  if ('file' in condition) return (files[condition.file.toLowerCase()] ?? 'Missing') === condition.state
  return true
}

export const kindOf = (option: FomodOption, flags: Flags, files: FileStates): OptionKind =>
  option.kinds.find(({ when }) => isMet(when, flags, files))?.kind ?? option.kind

/** What the choices up to a step have set. Steps that do not show set nothing. */
export function flagsBefore(fomod: Fomod, picks: Picks, step: number, files: FileStates): Flags {
  const flags = new Map<string, string>()
  for (const [s, { when, groups }] of fomod.steps.slice(0, step).entries()) {
    if (!isMet(when, flags, files)) continue
    const set = groups.flatMap(({ options }, g) => options.filter((_, o) => picks[s]?.[g]?.includes(o)).flatMap((option) => option.flags))
    for (const { name, value } of set) flags.set(name, value)
  }
  return flags
}
export const isShown = (fomod: Fomod, picks: Picks, step: number, files: FileStates): boolean => isMet(fomod.steps[step]!.when, flagsBefore(fomod, picks, step, files), files)

/** Makes the choices of a group fit its rules: what is required is on, what cannot be used is off, and one is chosen where one has to be. */
export function settle({ kind, options }: FomodGroup, chosen: number[], flags: Flags, files: FileStates): number[] {
  const kinds = options.map((option) => kindOf(option, flags, files))
  if (kind === 'SelectAll') return options.map((_, i) => i)
  const required = kinds.flatMap((one, i) => (one === 'Required' ? [i] : []))
  const usable = chosen.filter((i) => kinds[i] !== undefined && kinds[i] !== 'NotUsable')
  const isSingle = kind === 'SelectExactlyOne' || kind === 'SelectAtMostOne'
  if (isSingle) {
    const one = required[0] ?? usable.at(-1)
    if (one !== undefined) return [one]
  } else {
    const all = [...new Set([...required, ...usable])].sort((a, b) => a - b)
    if (all.length > 0) return all
  }
  if (kind !== 'SelectExactlyOne' && kind !== 'SelectAtLeastOne') return []
  const first = [kinds.indexOf('Recommended'), kinds.findIndex((one) => one !== 'NotUsable')].find((i) => i >= 0)
  return first === undefined ? [] : [first]
}

/** Goes through all steps in order, because a choice can change what comes after it. What has no choice yet starts with what the mod recommends. */
export function settleAll(fomod: Fomod, picks: Picks, files: FileStates): Picks {
  const next: Picks = []
  for (const [s, { groups }] of fomod.steps.entries()) {
    const flags = flagsBefore(fomod, next, s, files)
    next.push(groups.map((group, g) => {
      const recommended = group.options.flatMap((option, o) => (kindOf(option, flags, files) === 'Recommended' ? [o] : []))
      // Of several recommended ones, the first counts where only one can be chosen.
      const start = picks[s]?.[g] ?? (group.kind === 'SelectExactlyOne' || group.kind === 'SelectAtMostOne' ? recommended.slice(0, 1) : recommended)
      return settle(group, start, flags, files)
    }))
  }
  return next
}

/** The files that these choices add, in the order in which later ones win. */
export function chosenFiles(fomod: Fomod, picks: Picks, files: FileStates): FomodFile[] {
  const found = [...fomod.required]
  for (const [s, { groups }] of fomod.steps.entries()) {
    const flags = flagsBefore(fomod, picks, s, files)
    const shows = isShown(fomod, picks, s, files)
    for (const [g, { options }] of groups.entries()) {
      for (const [o, option] of options.entries()) {
        const isChosen = shows && picks[s]?.[g]?.includes(o) === true
        const isUsable = kindOf(option, flags, files) !== 'NotUsable'
        found.push(...option.files.filter(({ always, ifUsable }) => isChosen || always || (ifUsable && isUsable)))
      }
    }
  }
  const flags = flagsBefore(fomod, picks, fomod.steps.length, files)
  for (const { when, files: more } of fomod.also) if (isMet(when, flags, files)) found.push(...more)
  return found.map((file, i) => ({ file, i })).sort((a, b) => a.file.priority - b.file.priority || a.i - b.i).map(({ file }) => file)
}

/** Every file that a condition asks for. */
export function filesAsked(fomod: Fomod): string[] {
  const found = new Set<string>()
  const look = (condition: Condition | undefined): void => {
    if (!condition) return
    if ('all' in condition) condition.all.forEach(look)
    else if ('any' in condition) condition.any.forEach(look)
    else if ('file' in condition) found.add(condition.file)
  }
  look(fomod.needs)
  for (const { when, groups } of fomod.steps) {
    look(when)
    for (const { options } of groups) for (const { kinds } of options) for (const kind of kinds) look(kind.when)
  }
  for (const { when } of fomod.also) look(when)
  return [...found]
}

/** Versions that the mod asks for, which the user has to check. */
export function versionsAsked(condition: Condition | undefined): { version: string; of: 'game' | 'other' }[] {
  if (!condition) return []
  if ('all' in condition) return condition.all.flatMap(versionsAsked)
  if ('any' in condition) return condition.any.flatMap(versionsAsked)
  return 'version' in condition ? [condition] : []
}

/** Whether these are choices at all, whatever they are for. */
export const arePicks = (value: unknown): value is Picks =>
  Array.isArray(value) && value.length <= 500 && value.every((step) => Array.isArray(step) && step.length <= 500 && step.every((group) => Array.isArray(group) && group.length <= 5000 && group.every((one) => Number.isInteger(one) && one >= 0)))
