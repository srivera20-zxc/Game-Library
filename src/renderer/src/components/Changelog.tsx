import { CHANGELOG } from '../changelog'
import { Dialog } from './Dialog'

export function Changelog({ version, onClose }: { version: string | undefined; onClose: () => void }) {
  return (
    <Dialog wide readOnly title="What’s new" confirm="Close" onConfirm={onClose} onClose={onClose}>
      {CHANGELOG.map((release) => (
        <section key={release.version} className="release">
          <h3>{release.version}{release.version === version && <span className="release-now">This version</span>}</h3>
          <ul>{release.changes.map((change) => <li key={change}>{change}</li>)}</ul>
        </section>
      ))}
    </Dialog>
  )
}
