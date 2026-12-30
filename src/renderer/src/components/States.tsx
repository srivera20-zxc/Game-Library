import type { ReactNode } from 'react'
import type { StoreStatus } from '../../../shared/types'
import type { Toast } from '../useLibrary'
import { Icon } from './Icon'

export const State = ({ title, text, children, alert }: { title: string; text?: string; children?: ReactNode; alert?: boolean }) => (
  <div className="state" role={alert ? 'alert' : undefined}>
    <h2>{title}</h2>
    {text && <p>{text}</p>}
    {children && <div className="state-actions">{children}</div>}
  </div>
)

export const Loading = () => (
  <div className="skeleton" role="status" aria-label="Loading your library">
    {Array.from({ length: 18 }, (_, i) => <span key={i} className="cover" />)}
  </div>
)

interface FirstRunProps {
  statuses: StoreStatus[]
  pending: ReadonlySet<string>
  onSettings: () => void
  onScan: () => void
}

export function FirstRun({ statuses, pending, onSettings, onScan }: FirstRunProps) {
  const syncing = statuses.some((status) => status.syncing) || pending.has('sync')
  return (
    <div className="state first-run">
      <h2>Add your games</h2>
      <p>Games installed on this PC are found automatically. A free Steam key adds the rest of your Steam library, with playtime. For other stores, signing in does the same.</p>
      <ul>
        <li><span>Steam</span><button type="button" className="button" onClick={onSettings}>Add Steam key</button></li>
        <li><span>Epic</span><span className="muted">No sign-in needed</span></li>
        <li><span>PC Game Pass</span><span className="muted">No sign-in needed</span></li>
        <li><span>GOG, Ubisoft, EA and Battle.net</span><button type="button" className="button" onClick={onSettings}>Connect in Settings</button></li>
      </ul>
      <button type="button" className="button primary" disabled={syncing} onClick={onScan}>{syncing ? 'Looking for games' : 'Scan this PC'}</button>
    </div>
  )
}

export interface Notice {
  key: string
  text: string
  problem: boolean
  /** Whether settings is where the user can act on it. */
  settings: boolean
  /** Another place to go to. */
  link?: { label: string; onSelect: () => void }
}

export const Notices = ({ notices, onSettings, onDismiss }: { notices: Notice[]; onSettings: () => void; onDismiss: (key: string) => void }) => (
  <>
    {notices.map(({ key, text, problem, settings, link }) => (
      <div key={key} className={`notice ${problem ? 'problem' : ''}`} role="status">
        {problem && <Icon name="warning" />}
        <span>{text}</span>
        {settings && <button type="button" className="link" onClick={onSettings}>Open settings</button>}
        {link && <button type="button" className="link" onClick={link.onSelect}>{link.label}</button>}
        <button type="button" className="icon-button" aria-label="Dismiss" title="Dismiss" onClick={() => onDismiss(key)}><Icon name="close" /></button>
      </div>
    ))}
  </>
)

export const Toasts = ({ toasts, onDismiss, children }: { toasts: Toast[]; onDismiss: (id: number) => void; children?: ReactNode }) => (
  <div className="toasts" aria-live="assertive">
    {children}
    {toasts.map(({ id, kind, text, actions = [] }) => (
      <div key={id} className={`toast ${kind}`}>
        {kind === 'error' && <Icon name="warning" />}
        <span>{text}</span>
        {actions.map(({ label, onSelect }) => <button key={label} type="button" className="link" onClick={() => { onDismiss(id); onSelect() }}>{label}</button>)}
        <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => onDismiss(id)}><Icon name="close" /></button>
      </div>
    ))}
  </div>
)
