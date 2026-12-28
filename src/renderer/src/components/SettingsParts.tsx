import { createContext, useContext, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'

/** What is searched for, and which parts are open. Shared by every part of the page. */
export interface SettingsPage {
  /** Keeps what is open on one page apart from the other. */
  area: 'settings' | 'overlay'
  query: string
  isOpen(id: string): boolean
  onFold(id: string, open: boolean): void
}
export const PageContext = createContext<SettingsPage>({ area: 'settings', query: '', isOpen: () => false, onFold: () => undefined })
const TitleContext = createContext('')

const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export const matches = (query: string, text: string): boolean => plain(query).split(/\s+/).every((word) => plain(text).includes(word))

/** One category. Closed, it is a single line that says how things stand. While searching, only those with a hit show, opened. */
export function Category({ id, title, icon, summary, words = '', warn = false, children }: { id: string; title: string; icon: IconName; summary?: string; words?: string; warn?: boolean; children: ReactNode }) {
  const page = useContext(PageContext)
  const open = page.query !== '' || page.isOpen(`${page.area}:${id}`)
  return (
    <section className="category" aria-labelledby={`${id}-title`}>
      <h2>
        <button type="button" className="category-head" aria-expanded={open} aria-controls={`${id}-body`} disabled={page.query !== ''} onClick={() => page.onFold(`${page.area}:${id}`, !open)}>
          <span className="category-icon"><Icon name={icon} /></span>
          <span className="category-title" id={`${id}-title`}>{title}</span>
          {summary && <span className={`category-summary ${warn ? 'warn' : ''}`}>{summary}</span>}
          <Icon name="chevron" className="chevron" />
        </button>
      </h2>
      <div className="category-body" id={`${id}-body`} hidden={!open}>
        <TitleContext value={`${title} ${words}`}>{children}</TitleContext>
      </div>
    </section>
  )
}

/** A part of a category that the search can find. `words`: what it says, and other words for it. */
export function Part({ words, className = '', children }: { words: string; className?: string; children: ReactNode }) {
  const { query } = useContext(PageContext)
  const title = useContext(TitleContext)
  return <div className={`part ${className}`} data-hit={matches(query, `${title} ${words}`) || undefined}>{children}</div>
}

/** The rest of an explanation, for who wants to know. */
export const More = ({ children }: { children: ReactNode }) => <details className="more"><summary>More</summary><div>{children}</div></details>

interface SwitchProps {
  id: string
  label: string
  /** One short line. */
  help: string
  more?: string
  words?: string
  checked: boolean
  disabled?: boolean
  /** Belongs to the switch above it. */
  under?: boolean
  onChange: (on: boolean) => void
}

export function Switch({ id, label, help, more, words = '', checked, disabled = false, under = false, onChange }: SwitchProps) {
  return (
    <Part words={`${label} ${help} ${more ?? ''} ${words}`} className={under ? 'under' : ''}>
      <div className="switch-row">
        <div>
          <label htmlFor={id}>{label}</label>
          <p id={`${id}-help`}>{help}</p>
          {more && <More>{more}</More>}
        </div>
        <input type="checkbox" role="switch" id={id} aria-describedby={`${id}-help`} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      </div>
    </Part>
  )
}
