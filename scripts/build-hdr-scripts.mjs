// Puts "HDR on.exe" and "HDR off.exe" in release/HDR scripts, for use in other launchers.
import { execFileSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const helper = join(root, 'native/overlay-helper')
const out = join(root, 'release/HDR scripts')
const compiler = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe')

mkdirSync(out, { recursive: true })
for (const [name, symbol] of [['HDR on', 'ON'], ['HDR off', 'OFF']]) {
  execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/warnaserror+', '/codepage:65001', `/define:${symbol}`, '/r:System.Core.dll', `/win32manifest:${join(helper, 'app.manifest')}`, `/out:${join(out, `${name}.exe`)}`, join(root, 'native/hdr-scripts/HdrScript.cs'), join(helper, 'Hdr.cs'), join(helper, 'Programs.cs')], { stdio: 'inherit' })
}
