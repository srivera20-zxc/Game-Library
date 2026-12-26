import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {},
  preload: {
    build: {
      // A sandboxed preload cannot be an ES module.
      rollupOptions: { input: { index: 'src/preload/index.ts', overlay: 'src/preload/overlay.ts' }, output: { format: 'cjs', entryFileNames: '[name].cjs' } }
    }
  },
  renderer: {
    plugins: [react()],
    build: { rollupOptions: { input: { index: 'src/renderer/index.html', overlay: 'src/renderer/overlay.html' } } }
  }
})
