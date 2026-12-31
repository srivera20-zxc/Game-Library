import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import type { LibraryApi } from '../../shared/types'
import { sameName } from '../../shared/collections'
import { App } from './App'
import { moveEmptyCollections } from './prefs'
import './themes.css'
import './styles.css'
import './random.css'
import './shine.css'
import './update.css'
import './overlay.css'
import './deals.css'
import './storage.css'
import './mods.css'
import './nexus.css'
import './modmanager.css'
import './emulators.css'
import './saves.css'
import './automations.css'
import './overlay-editor.css'

async function findApi(): Promise<LibraryApi | undefined> {
  const { library } = window as unknown as { library?: LibraryApi }
  if (library) return library
  // The build replaces DEV with false, which drops this branch and the mock file.
  if (import.meta.env.DEV) return (await import('./mock')).createMock()
  return undefined
}

const root = createRoot(document.getElementById('root')!)
void findApi().then((api) => {
  if (api) {
    void moveEmptyCollections(async (name) => {
      const { collections } = await api.getSnapshot()
      return collections.some((other) => sameName(other.name, name)) || (await api.createCollection({ name })).ok
    })
  }
  root.render(
    <StrictMode>
      {api ? (
        <App api={api} />
      ) : (
        <div className="state state-full" role="alert">
          <h1>Game Library could not start</h1>
          <p>The connection to the app is missing. Close Game Library and open it again.</p>
        </div>
      )}
    </StrictMode>
  )
})
