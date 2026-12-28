import { CHANGELOG, type Release } from '../changelog'
import { Dialog } from './Dialog'

/** `news`: only what is new since the last time, once after an update. */
export function Changelog({ version, news, onAll, onClose }: { version: string | undefined; news?: Release[]; onAll?: () => void; onClose: () => void }) {
  return (
    <Dialog wide={!news} readOnly title={news ? `What’s new in ${version}` : 'What’s new'} confirm={news ? 'Got it' : 'Close'} aside={onAll && <button type="button" className="link" onClick={onAll}>All versions</button>} onConfirm={onClose} onClose={onClose}>
      {(news ?? CHANGELOG).map((release) => (
        <section key={release.version} className="release">
          {news?.length !== 1 && <h3>{release.version}{release.version === version && <span className="release-now">This version</span>}</h3>}
          <ul>{release.changes.map((change) => <li key={change}>{change}</li>)}</ul>
        </section>
      ))}
    </Dialog>
  )
}
