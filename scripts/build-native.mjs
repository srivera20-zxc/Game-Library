// Puts the overlay's own programs in out/native: the helper, compiled with the C# compiler that is part of Windows, and PresentMon.
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const source = join(root, 'native/overlay-helper')
const out = join(root, 'out/native')
const compiler = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe')
if (!existsSync(compiler)) throw new Error('The C# compiler of .NET Framework 4 is missing.')

rmSync(out, { recursive: true, force: true })
mkdirSync(out, { recursive: true })
const files = readdirSync(source).filter((name) => name.endsWith('.cs')).map((name) => join(source, name))
execFileSync(compiler, ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/unsafe', '/warnaserror+', '/codepage:65001', '/r:System.Core.dll', `/win32manifest:${join(source, 'app.manifest')}`, `/out:${join(out, 'overlay-helper.exe')}`, ...files], { stdio: 'inherit' })
cpSync(join(root, 'resources/presentmon'), join(out, 'presentmon'), { recursive: true })
