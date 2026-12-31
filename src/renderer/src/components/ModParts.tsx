import { useMemo, useRef, useState, type ReactNode } from 'react'
import type { CategoryColour } from '../../../shared/mods'
import { formatSize } from '../format'
import type { Chip as ChipOf, ModLayout } from '../mods-view'
import { Icon, type IconName } from './Icon'

/** Small parts that several views of the Mods page share. */

export function SearchBox({ label, value, onChange, autoFocus }: { label: string; value: string; onChange: (text: string) => void; autoFocus?: boolean }) {
  const box = useRef<HTMLInputElement>(null)
  return (
    <div className="search">
      <Icon name="search" />
      <input ref={box} type="text" className="settings-search" autoFocus={autoFocus} aria-label={label} placeholder={label} maxLength={100} spellCheck={false} value={value} onChange={({ target }) => onChange(target.value)}
        onKeyDown={(event) => { if (event.key === 'Escape' && value) { event.preventDefault(); event.stopPropagation(); onChange('') } }} />
      {value && <button type="button" className="icon-button" aria-label="Clear search" title="Clear" onClick={() => { onChange(''); box.current?.focus() }}><Icon name="close" /></button>}
    </div>
  )
}

/** The filters that are on. Each one goes away by itself. */
export function Chips<T>({ chips, onChange, onClear }: { chips: (ChipOf & { rest: T })[]; onChange: (rest: T) => void; onClear: () => void }) {
  if (chips.length === 0) return null
  return (
    <div className="mod-chips" role="group" aria-label="Filters that are on">
      {chips.map(({ text, rest }) => <button key={text} type="button" className="chip" title={`Take away: ${text}`} onClick={() => onChange(rest)}><span>{text}</span><Icon name="close" /></button>)}
      <button type="button" className="link" onClick={onClear}>Clear all</button>
    </div>
  )
}

export function Choice<T extends string>({ label, all, value, onChange }: { label: string; all: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void }) {
  return <div className="segmented words" role="group" aria-label={label}>{all.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}</div>
}

export const LayoutChoice = ({ value, onChange }: { value: ModLayout; onChange: (layout: ModLayout) => void }) => (
  <div className="segmented" role="group" aria-label="Layout">
    {([['grid', 'catalogue', 'Grid'], ['list', 'list', 'List']] as [ModLayout, IconName, string][]).map(([id, icon, text]) => <button key={id} type="button" aria-label={text} title={text} aria-pressed={value === id} onClick={() => onChange(id)}><Icon name={icon} /></button>)}
  </div>
)

export const SortDirection = ({ turned, disabled, onChange }: { turned: boolean; disabled?: boolean; onChange: (turned: boolean) => void }) => (
  <button type="button" className="icon-button" aria-label="The other way round" title="The other way round" aria-pressed={turned} disabled={disabled} onClick={() => onChange(!turned)}><Icon name="arrow" className={turned ? 'up' : ''} /></button>
)

export const FilterChip = ({ on, count, onClick, children }: { on: boolean; count?: number | undefined; onClick: () => void; children: ReactNode }) => (
  <button type="button" className="chip" aria-pressed={on} onClick={onClick}><span>{children}</span>{count !== undefined && <span className="nav-count">{count.toLocaleString('en')}</span>}</button>
)

export const CategoryTag = ({ name, colour }: { name: string; colour?: CategoryColour | undefined }) => <span className="mod-category" data-colour={colour ?? 'grey'} title={`Category: ${name}`}><span>{name}</span></span>

export const BackButton = ({ label, onClick, buttonRef }: { label: string; onClick: () => void; buttonRef?: React.Ref<HTMLButtonElement> }) => <button ref={buttonRef} type="button" className="button" onClick={onClick}><Icon name="chevron" className="left" />{label}</button>

interface TreeFile {
  path: string
  bytes?: number
  /** What to say about it. */
  note?: ReactNode
  warns?: boolean
}
interface Folder {
  name: string
  folders: Folder[]
  files: (TreeFile & { name: string })[]
  count: number
  warns: boolean
}
function toTree(files: TreeFile[]): Folder {
  const root: Folder = { name: '', folders: [], files: [], count: 0, warns: false }
  const known = new Map<string, Folder>([['', root]])
  const folderAt = (path: string): Folder => {
    const found = known.get(path.toLowerCase())
    if (found) return found
    const at = path.lastIndexOf('\\')
    const folder: Folder = { name: path.slice(at + 1), folders: [], files: [], count: 0, warns: false }
    folderAt(at < 0 ? '' : path.slice(0, at)).folders.push(folder)
    known.set(path.toLowerCase(), folder)
    return folder
  }
  for (const file of files) {
    const at = file.path.lastIndexOf('\\')
    folderAt(at < 0 ? '' : file.path.slice(0, at)).files.push({ ...file, name: file.path.slice(at + 1) })
  }
  const settle = (folder: Folder): Folder => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name)).forEach(settle)
    folder.files.sort((a, b) => Number(b.warns ?? false) - Number(a.warns ?? false) || a.name.localeCompare(b.name))
    folder.count = folder.files.length + folder.folders.reduce((sum, { count }) => sum + count, 0)
    folder.warns = folder.files.some(({ warns }) => warns) || folder.folders.some(({ warns }) => warns)
    // A folder with nothing but another folder shows as one line.
    while (folder.name && folder.files.length === 0 && folder.folders.length === 1) {
      const [only] = folder.folders
      folder.name = `${folder.name}\\${only!.name}`
      folder.files = only!.files
      folder.folders = only!.folders
    }
    return folder
  }
  return settle(root)
}

const MOST_OPEN = 12
const STEP = 200
/** Files in their folders. What is in a closed folder is not on the page, so that thousands of files cost nothing. */
export function FileTree({ files, label }: { files: TreeFile[]; label: string }) {
  const root = useMemo(() => toTree(files), [files])
  return <div className="mod-tree" role="group" aria-label={label}><Level folder={root} open={root.count <= MOST_OPEN} /></div>
}
function Level({ folder, open }: { folder: Folder; open: boolean }) {
  const [shown, setShown] = useState(STEP)
  return (
    <ul>
      {folder.folders.map((one) => <Branch key={one.name} folder={one} start={open || one.warns} />)}
      {folder.files.slice(0, shown).map(({ path, name, bytes, note, warns }) => <li key={path} data-warns={warns || undefined}><span className="mod-tree-name">{name}</span>{note && <span className="mod-tree-note">{note}</span>}{bytes !== undefined && <span className="muted">{bytes < 1024 ** 2 ? `${Math.max(1, Math.round(bytes / 1024)).toLocaleString('en')} KB` : formatSize(bytes)}</span>}</li>)}
      {folder.files.length > shown && <li><button type="button" className="link" onClick={() => setShown(shown + STEP)}>Show {Math.min(STEP, folder.files.length - shown)} more</button></li>}
    </ul>
  )
}
function Branch({ folder, start }: { folder: Folder; start: boolean }) {
  const [open, setOpen] = useState(start)
  return (
    <li className="mod-branch">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name="chevron" /><span className="mod-tree-name">{folder.name}</span><span className="muted">{folder.count === 1 ? '1 file' : `${folder.count.toLocaleString('en')} files`}</span></button>
      {open && <Level folder={folder} open={start && folder.count <= MOST_OPEN} />}
    </li>
  )
}
