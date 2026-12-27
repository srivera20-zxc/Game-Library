// Opens the app, or a mockup, on its own Windows desktop, so nothing appears on the user's screens.
//   node factory/tools/look.mjs <steps.json>
// steps.json:
//   { "open": "app" or "factory/mockups/GL-001.html", "profile": "end-user", "wait": 8,
//     "args": ["--startup"],
//     "steps": [{ "js": "expression or (async () => {...})()", "shot": "name.png", "wait": 1 }] }
// Every part of a step is optional. Results are printed and pictures go to factory/.work/shots.
// The app runs from out/, so build first. Its data lives in factory/.work/profiles, never in the user's own profile.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const tools = dirname(fileURLToPath(import.meta.url))
const root = resolve(tools, '../..')
const work = join(root, 'factory/.work')
const { open = 'app', profile = 'default', wait = open === 'app' ? 8 : 1, args: extra = [], steps = [] } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
if (!/^[a-z0-9-]+$/.test(profile)) throw new Error('A profile name has only small letters, digits and hyphens.')

// These would start, install or remove real games, or touch the user's Steam key.
const FORBIDDEN = /runAction|openDlssManager|setSteamApiKey|disconnectSteam|openSteamKeyPage|fixOverlaySource/
for (const { js = '' } of steps) if (FORBIDDEN.test(js)) throw new Error('A step may not start, install or remove games, or touch the Steam key.')
const GUARD = `(() => {
  const no = /^(Play|Open|Install|Add key|Disconnect|DLSS 5 Manager|Start MSI Afterburner|Start RivaTuner|Get MSI Afterburner|Get RivaTuner|Allow recording)$|^(Uninstall|Open) /
  const stop = (event) => {
    const control = event.target instanceof Element && event.target.closest('button, [role=menuitem], a')
    const name = control && (control.getAttribute('aria-label') || control.textContent || '').trim()
    if (!control || !no.test(name)) return
    event.preventDefault(); event.stopImmediatePropagation()
    console.warn('look.mjs blocked: ' + name)
  }
  for (const type of ['click', 'submit']) window.addEventListener(type, stop, true)
})()`

const shots = join(work, 'shots')
const data = join(work, 'profiles', open === 'app' ? profile : 'mockups')
for (const folder of [shots, data]) mkdirSync(folder, { recursive: true })
const port = 9400 + Math.floor(Math.random() * 500)
const pidFile = join(work, `run-${port}.pid`)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const target = open === 'app' ? root : join(tools, 'page')
const args = [`"${target}"`, `"--user-data-dir=${data}"`, `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--disable-features=CalculateNativeWinOcclusion',
  ...extra, ...(open === 'app' ? [] : [`"--page=${pathToFileURL(resolve(root, open)).href}"`])].join(' ')
const desk = spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', join(tools, 'desk.ps1'), pidFile, join(root, 'node_modules/electron/dist/electron.exe'), args],
  { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
desk.stdout.on('data', (text) => (output += text))
desk.stderr.on('data', (text) => (output += text))

try {
  let page
  for (let i = 0; i < 60 && !page && desk.exitCode === null; i++) {
    await sleep(300)
    try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(({ type }) => type === 'page') } catch {}
  }
  if (!page) throw new Error('No page opened.')
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = fail })
  let id = 0
  const waiting = new Map()
  socket.onmessage = ({ data: text }) => {
    const message = JSON.parse(text)
    waiting.get(message.id)?.(message)
    const { method, params } = message
    if (method === 'Runtime.exceptionThrown') console.log('PAGE ERROR', params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    if (method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(params.type)) console.log('CONSOLE', params.args.map(({ value }) => value).join(' ').slice(0, 300))
  }
  const send = (method, params = {}) => Promise.race([
    new Promise((done) => { waiting.set(++id, done); socket.send(JSON.stringify({ id, method, params })) }),
    sleep(20_000).then(() => ({ error: { message: 'Timed out.' } }))
  ])
  const run = async (expression) => {
    const { result, error } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (error || result.exceptionDetails) return `ERROR ${error?.message ?? result.exceptionDetails.exception?.description ?? result.exceptionDetails.text}`
    return result.result.value
  }
  // `page`: part of the address of another window, for example `overlay.html`.
  const shootOther = async (address) => {
    const other = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(({ url }) => url.includes(address))
    if (!other) return { error: { message: 'That window is not open.' } }
    const second = new WebSocket(other.webSocketDebuggerUrl)
    await new Promise((done, fail) => { second.onopen = done; second.onerror = fail })
    const answer = new Promise((done) => { second.onmessage = ({ data: text }) => done(JSON.parse(text)) })
    second.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: { format: 'png' } }))
    return Promise.race([answer, sleep(10_000).then(() => ({ error: { message: 'Timed out.' } }))]).finally(() => second.close())
  }
  await send('Runtime.enable')
  await sleep(wait * 1000)
  if (open === 'app') await run(GUARD)
  for (const [i, step] of steps.entries()) {
    if (step.js) console.log(`step ${i + 1}:`, JSON.stringify(await run(step.js)))
    // Real clicks and key presses, unlike events made in the page. `click`: { on: selector, button, move, down, hold, wheel }
    if (step.click) {
      const { on, button = 'left', move = 0, down = 0, hold = 0, wheel = 0 } = step.click
      const at = await run(`(() => { const b = document.querySelector(${JSON.stringify(on)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
      const mouse = (type, x = at.x, buttons = 0, y = at.y) => send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? 'none' : button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 })
      const held = { left: 1, right: 2, middle: 4 }[button]
      await mouse('mouseMoved')
      await mouse('mousePressed', at.x, held)
      if (move || down) await mouse('mouseMoved', at.x + move, held, at.y + down)
      await sleep(hold)
      if (wheel) {
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: wheel, buttons: held })
        await sleep(150)
      }
      await mouse('mouseReleased', at.x + move, 0, at.y + down)
    }
    // `press`: { key, code, ctrl, shift }
    if (step.press) {
      const { key, code, ctrl, shift } = step.press
      const about = { key, code, windowsVirtualKeyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0, modifiers: (ctrl ? 2 : 0) + (shift ? 8 : 0) }
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...about })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...about })
    }
    for (const text of step.type ?? '') {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: text, text })
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: text })
    }
    await sleep((step.wait ?? 0.5) * 1000)
    if (step.shot) {
      const { result, error } = step.page ? await shootOther(step.page) : await send('Page.captureScreenshot', { format: 'png' })
      const file = join(shots, basename(step.shot))
      if (result) writeFileSync(file, Buffer.from(result.data, 'base64'))
      console.log(result ? `picture: ${file}` : `no picture: ${error.message}`)
    }
  }
  // Closing the window alone would leave the app in the tray.
  void run(`(async () => { ${open === 'app' ? 'await window.library.updateSettings({ closeToTray: false }); ' : ''}window.close() })()`)
} catch (error) {
  console.log('FAILED', error.message)
  process.exitCode = 1
}
await Promise.race([new Promise((done) => (desk.exitCode === null ? desk.once('exit', done) : done())), sleep(8000)])
if (desk.exitCode === null && existsSync(pidFile)) {
  try { process.kill(Number(readFileSync(pidFile, 'utf8'))) } catch {}
  await sleep(1000)
}
if (output.trim()) console.log(output.trim())
rmSync(pidFile, { force: true })
process.exit()
