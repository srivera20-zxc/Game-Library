import { gameCount } from '../format'
import type { Flag } from '../library'
import { Icon, type IconName } from './Icon'
import { Menu, type MenuItem } from './Popup'

interface Props {
  count: number
  total: number
  /** Whether every selected game already has it, which turns the button into its opposite. */
  all: Record<Exclude<Flag, 'noFocus'> | 'hdr', boolean>
  /** Whether any selected game is installed. HDR is only for those. */
  installed: boolean
  collections: MenuItem[]
  /** Missing: none are set up, or no selected game is installed. */
  automations: MenuItem[] | undefined
  onFlag: (flag: Flag | 'hdr', on: boolean) => void
  /** Only in a collection, as is onRemove. */
  moveTo: MenuItem[] | undefined
  onRemove: (() => void) | undefined
  onSelectAll: () => void
  onClear: () => void
}

export function SelectionBar({ count, total, all, installed, collections, automations, moveTo, onFlag, onRemove, onSelectAll, onClear }: Props) {
  const flag = (name: keyof Props['all'], icon: IconName, off: string, on: string) => (
    <button type="button" className="button compact" disabled={count === 0} onClick={() => onFlag(name, !all[name])}><Icon name={icon} />{all[name] ? on : off}</button>
  )
  return (
    <section className="selection-bar" aria-label="Selected games">
      <p role="status">{count === 0 ? 'Click games to select them' : `${gameCount(count)} selected`}</p>
      {count < total && <button type="button" className="link" title="Ctrl+A" onClick={onSelectAll}>Select all {total.toLocaleString('en')}</button>}
      <span className="toolbar-gap" />
      {count > 0 && (
        <>
          <Menu label="Add to collection" className="button compact" items={collections}><Icon name="plus" />Add to collection</Menu>
          {moveTo && <Menu label="Move to collection" className="button compact" items={moveTo}><Icon name="move" />Move to</Menu>}
          {onRemove && <button type="button" className="button compact" onClick={onRemove}><Icon name="close" />Remove from this collection</button>}
          {flag('finished', 'flag', 'Mark finished', 'Mark not finished')}
          {flag('favourite', 'star', 'Favourite', 'Not favourite')}
          {installed && flag('hdr', 'screen', 'Turn on HDR', 'No HDR')}
          {automations && <Menu label="Automations" className="button compact" items={automations}><Icon name="automatic" /><span className="auto-word" title="Automations">Automations</span></Menu>}
          {flag('hidden', 'hidden', 'Hide', 'Show in library')}
        </>
      )}
      <button type="button" className="button compact select-button" title="Escape" onClick={onClear}>{count > 0 ? 'Clear' : 'Cancel'}</button>
    </section>
  )
}
