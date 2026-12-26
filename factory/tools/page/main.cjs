// Shows one local page for a screenshot. The address comes from look.mjs.
const { app, BrowserWindow } = require('electron')
app.whenReady().then(() => {
  const window = new BrowserWindow({ width: 1280, height: 800, webPreferences: { sandbox: true } })
  window.loadURL(process.argv.find((value) => value.startsWith('--page=')).slice(7))
})
app.on('window-all-closed', () => app.quit())
