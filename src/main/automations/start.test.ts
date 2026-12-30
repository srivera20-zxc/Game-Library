import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it, onTestFinished } from 'vitest'
import { sendClose } from '../close-game'
import { makeFiles } from '../providers/testing'
import { realSystem } from '../providers/system'
import { batchLine, buildCommand, createHosts, kindOf, quote, subsystemOf } from './command'
import { cleanEnvironment, createFinder, createStarter, Tail, type FindOpen } from './start'

/** These start small real programs in temporary folders, without a window. */

const HELPER = join(process.cwd(), 'out/native/overlay-helper.exe')
const NODE = process.execPath
const hosts = createHosts(realSystem.run, process.env.LOCALAPPDATA ?? '')
const starter = createStarter(realSystem.run, HELPER)
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function run(file: string, args: string[], folder: string): Promise<{ code: number | undefined; output: string | undefined }> {
  const kind = kindOf(file)!
  const running = await starter.start(buildCommand(kind, file, (await hosts(kind, file))!, args, folder, 'hidden'), 'hidden', true)
  const code = await running.ended
  return { code, output: running.output() }
}

const NASTY = ['plain', 'two words', '', 'a"b', '"', '&calc', '& echo hacked', '%PATH%', '%CD%', '100%', '^', '|more', '>out.txt', '<in', '(x)', '!VAR!', "it's", 'a\\', 'a b\\', 'a\\"b', '\\\\server\\x y\\', ',;=', '*', '?', '-x', '/c', 'é ü', '" & echo hacked & "', '%%', '%cd:~0,1%', '$(calc)', '`calc`', ';calc', '@x', '{}', '[1]']

describe('arguments', () => {
  it('reach a program exactly as they were written', async () => {
    const folder = await makeFiles({ 'my args.mjs': 'process.stdout.write(JSON.stringify(process.argv.slice(2)))' })
    const { output } = await run(NODE, [join(folder, 'my args.mjs'), ...NASTY], folder)
    expect(JSON.parse(output!)).toEqual(NASTY)
  })

  it('reach a batch file without becoming commands, and a program that it calls', async () => {
    const folder = await makeFiles({
      'args.mjs': 'process.stdout.write(JSON.stringify(process.argv.slice(2)))',
      'my & file 100%.bat': `@echo off\r\n"${NODE}" "%~dp0args.mjs" %*\r\n`
    })
    // In one round each, so that one cannot hide another.
    for (let from = 0; from < NASTY.length; from += 9) {
      await Promise.all(NASTY.slice(from, from + 9).map(async (arg) => {
        const { output, code } = await run(join(folder, 'my & file 100%.bat'), [arg, 'end'], folder)
        expect([code, JSON.parse(output!)]).toEqual([0, [arg, 'end']])
      }))
    }
    const all = NASTY.slice(0, 20)
    expect(JSON.parse((await run(join(folder, 'my & file 100%.bat'), all, folder)).output!)).toEqual(all)
    expect(existsSync(join(folder, 'out.txt'))).toBe(false)
  }, 60_000)

  it('refuses what a batch file cannot take', () => {
    expect(() => batchLine('C:\\a.bat', ['one\ntwo'])).toThrow('more than one line')
    expect(() => batchLine('C:\\a.bat', ['x'.repeat(9000)])).toThrow('too long')
  })

  it('reach a PowerShell script as text, whatever the PC allows', async () => {
    const folder = await makeFiles({ 'my script.ps1': 'foreach ($one in $args) { Write-Output "[$one]" }\nWrite-Output (Get-ExecutionPolicy -Scope Process)\nexit 3\n' })
    const args = ['two words', '$(1+1)', '; calc', '`n', "it's", '&', '%PATH%']
    const { output, code } = await run(join(folder, 'my script.ps1'), args, folder)
    expect(output!.split('\n')).toEqual([...args.map((arg) => `[${arg}]`), 'Bypass'])
    expect(code).toBe(3)
  }, 30_000)

  it('reach a Windows script', async () => {
    const folder = await makeFiles({ 'a.vbs': 'For Each one In WScript.Arguments\r\nWScript.Echo "[" & one & "]"\r\nNext\r\nWScript.Quit 4\r\n' })
    expect(await run(join(folder, 'a.vbs'), ['two words', '&', '%PATH%'], folder)).toEqual({ code: 4, output: '[two words]\n[&]\n[%PATH%]' })
  }, 30_000)

  it('are quoted only where that is needed', () => {
    expect(['a', 'a b', '', 'a\\', 'a b\\', 'say "x"', 'C:\\a\\"'].map(quote)).toEqual(['a', '"a b"', '""', 'a\\', '"a b\\\\"', '"say \\"x\\""', '"C:\\a\\\\\\""'])
  })
})

describe('a program', () => {
  it('works in its folder, and does not get what is meant for this app', async () => {
    const folder = await makeFiles({ 'where.bat': '@cd\r\n@echo [%ELECTRON_RUN_AS_NODE%][%NODE_OPTIONS%]\r\n', 'in here/x': '' })
    process.env.ELECTRON_RUN_AS_NODE = '1'
    const { output } = await run(join(folder, 'where.bat'), [], join(folder, 'in here'))
    delete process.env.ELECTRON_RUN_AS_NODE
    expect(output!.toLowerCase()).toBe(`${join(folder, 'in here')}\n[][]`.toLowerCase())
    expect(Object.keys(cleanEnvironment({ Path: 'x', NODE_ENV: 'x', VITEST: 'x', npm_config_x: 'x', ELECTRON_RUN_AS_NODE: '1', Nodes: 'x' }))).toEqual(['Path', 'Nodes'])
  })

  it('that asks something goes on at once, because nobody can answer', async () => {
    const folder = await makeFiles({ 'ask.bat': '@echo off\r\nset /p x=Name? \r\npause\r\nexit /b 5\r\n' })
    expect((await run(join(folder, 'ask.bat'), [], folder)).code).toBe(5)
  })

  it('ends with everything that it has started', async () => {
    const folder = await makeFiles({
      'child.mjs': "import { writeFileSync } from 'node:fs'\nwriteFileSync('pid.txt', String(process.pid))\nsetInterval(() => {}, 1000)\n",
      'parent.bat': `@echo off\r\necho begun\r\n"${NODE}" child.mjs\r\n`
    })
    const running = await starter.start(buildCommand('batch', join(folder, 'parent.bat'), (await hosts('batch', ''))!, [], folder, 'hidden'), 'hidden', true)
    await expect.poll(() => existsSync(join(folder, 'pid.txt')), { timeout: 10_000 }).toBe(true)
    await wait(100)
    const pid = Number(await readFile(join(folder, 'pid.txt'), 'utf8'))
    await running.end()
    await running.ended
    await expect.poll(() => isOpen(pid), { timeout: 5000 }).toBe(false)
    expect(running.output()).toContain('begun')
  }, 20_000)

  it('says why it did not start', async () => {
    const folder = await makeFiles({ 'not.exe': 'this is text' })
    await expect(starter.start({ exe: join(folder, 'gone.exe'), line: '', folder }, 'hidden', true)).rejects.toThrow('not there any more')
    await expect(starter.start({ exe: join(folder, 'not.exe'), line: '', folder }, 'hidden', true)).rejects.toThrow()
  })
})

const isOpen = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('what a program writes', () => {
  it('is kept only at its end, however much it is', () => {
    const tail = new Tail()
    for (let line = 0; line < 100_000; line++) tail.add(Buffer.from(`line ${line}\r\n`))
    const lines = tail.text!.split('\n')
    expect(lines).toHaveLength(20)
    expect(lines.at(-1)).toBe('line 99999')
    const one = new Tail()
    one.add(Buffer.alloc(1_000_000, 'x'))
    expect(one.text!.length).toBeLessThanOrEqual(2000)
  })

  it('is read as UTF-8, or else as what older programs write, without colours and signs that cannot be shown', () => {
    const read = (...bytes: number[]): string | undefined => { const tail = new Tail(); tail.add(Buffer.from(bytes)); return tail.text }
    expect(read(...Buffer.from('é \u{1f408}'))).toBe('é \u{1f408}')
    expect(read(0xe9, 0x20, 0x61)).toBe('é a')
    expect(read(...Buffer.from('\x1b[31mred\x1b[0m\x07 a\tb'))).toBe('red a\tb')
    expect(read()).toBeUndefined()
  })
})

/** A stand-in for the helper writes down what it was given. Nothing here can make Windows ask. */
describe('as administrator', () => {
  const pretend = async (says: string, stay = false) => {
    const folder = await makeFiles({ 'fake.mjs': `import { writeFileSync } from 'node:fs'\nwriteFileSync('args.json', JSON.stringify(process.argv.slice(2)))\nconsole.log(${JSON.stringify(says)})\n${stay ? 'process.stdin.resume()' : ''}` })
    const ran: string[][] = []
    const on = createStarter(async (file, args) => { ran.push([file, ...args]); throw new Error('Access is denied.') }, NODE, (file, args, options) => {
      expect(file).toBe(NODE)
      return spawn(NODE, [join(folder, 'fake.mjs'), ...args], { ...options, cwd: folder })
    })
    return { on, ran, given: async () => JSON.parse(await readFile(join(folder, 'args.json'), 'utf8')) as string[] }
  }
  const hash = 'a'.repeat(64)

  it.each(['a b.exe', 'a.com', 'a.bat', 'a.cmd', 'a.ps1', 'a.ahk', 'a.vbs', 'a.js', 'a.wsf', 'a.py'])('goes to the helper with the same command line: %s', async (name) => {
    const { on, given } = await pretend('started 4242\nended 0')
    const file = `C:\\My Tools\\${name}`
    const kind = kindOf(file)!
    const command = buildCommand(kind, file, kind === 'program' ? file : 'C:\\host.exe', NASTY, 'C:\\My Tools', 'hidden')
    const running = await on.start({ ...command, asAdmin: { file, hash } }, 'hidden', true)
    expect(running.pid).toBe(4242)
    expect(await running.ended).toBe(0)
    expect(running.output()).toBeUndefined()
    const [start, show, folder, exe, line, verb, held, same] = await given()
    const text = (base64: string | undefined): string => Buffer.from(base64!, 'base64').toString('utf8')
    expect([start, show, verb, same]).toEqual(['--start', '0', 'runas', hash])
    expect([folder, exe, line, held].map(text)).toEqual(['C:\\My Tools', command.exe, command.line, file])
  })

  it('says why it did not start', async () => {
    const command = { exe: 'C:\\a.exe', line: '', folder: 'C:\\', asAdmin: { file: 'C:\\a.exe', hash } }
    await expect((await pretend('failed 1223')).on.start(command, 'hidden', true)).rejects.toThrow('You said no when Windows asked for permission.')
    await expect((await pretend('changed')).on.start(command, 'hidden', true)).rejects.toThrow('not the one that you chose')
    // Never without the question instead.
    await expect(createStarter(realSystem.run, 'C:\\gone\\helper.exe', () => { throw new Error('started') }).start(command, 'normal', false)).rejects.toThrow('is missing')
  })

  it('stays open when Windows does not let the app end it', async () => {
    const { on, ran } = await pretend('started 4242', true)
    const running = await on.start({ exe: 'C:\\a.exe', line: '', folder: 'C:\\', asAdmin: { file: 'C:\\a.exe', hash } }, 'hidden', true)
    await running.end()
    expect(ran).toEqual([['taskkill.exe', '/PID', '4242', '/T', '/F']])
    running.letGo()
    await running.ended
  })

  it.skipIf(!existsSync(HELPER))('the helper refuses a changed file before it asks', async () => {
    const folder = await makeFiles({ 'a.bat': 'exit' })
    const command = (file: string) => ({ exe: join(folder, 'gone.exe'), line: '', folder, asAdmin: { file: join(folder, file), hash } })
    await expect(starter.start(command('a.bat'), 'hidden', true)).rejects.toThrow('not the one that you chose')
    await expect(starter.start(command('b.bat'), 'hidden', true)).rejects.toThrow('not there any more')
  })
})

describe.skipIf(!existsSync(HELPER))('the helper, after npm run native', () => {
  const command = (folder: string, args: string[]): Parameters<typeof starter.start>[0] => ({ exe: NODE, line: args.map(quote).join(' '), folder })

  it('starts a program that stays open, finds it and what it started, and closes only those', async () => {
    const folder = await makeFiles({
      'stay.mjs': "import { writeFileSync } from 'node:fs'\nwriteFileSync(process.argv[2], JSON.stringify([process.pid, process.argv.slice(3)]))\nsetInterval(() => {}, 1000)\n",
      'launcher.mjs': "import { spawn } from 'node:child_process'\nspawn(process.execPath, ['stay.mjs', 'child.json'], { stdio: 'ignore', detached: true }).unref()\n"
    })
    const find: FindOpen = async (programs) => (await createFinder(HELPER)(programs)).filter(({ path }) => !path.endsWith('conhost.exe'))
    const send = sendClose(join(process.cwd(), 'out/native'))
    const read = async (name: string): Promise<[number, string[]]> => {
      await expect.poll(() => readFile(join(folder, name), 'utf8').catch(() => ''), { timeout: 10_000 }).not.toBe('')
      return JSON.parse(await readFile(join(folder, name), 'utf8')) as [number, string[]]
    }
    onTestFinished(() => { for (const one of [pid, child]) if (one && isOpen(one)) process.kill(one) })
    let [pid, child] = [0, 0]
    let args: string[]
    const direct = await starter.start(command(folder, ['stay.mjs', 'own.json', 'two words', 'a"b', '%PATH%', 'C:\\x y\\']), 'hidden', false)
    const at = Date.now()
    ;[pid, args] = await read('own.json')
    expect(pid).toBe(direct.pid)
    expect(args).toEqual(['two words', 'a"b', '%PATH%', 'C:\\x y\\'])
    direct.letGo()

    // A launcher that ends leaves the real program behind.
    const launcher = await starter.start(command(folder, ['launcher.mjs']), 'hidden', true)
    const launchedAt = Date.now()
    ;[child] = await read('child.json')
    expect(await launcher.ended).toBe(0)

    expect((await find([{ pid, at }])).map((one) => one.pid)).toEqual([pid])
    expect((await find([{ pid: launcher.pid, at: launchedAt }])).map((one) => one.pid)).toEqual([child])
    // The same number at another time is another program.
    expect(await find([{ pid, at: at - 3_600_000 }, { pid: child, at: at + 3_600_000 }])).toEqual([])
    expect((await find([{ pid, at }]))[0]!.path.toLowerCase()).toBe(NODE.toLowerCase())
    expect(await send('end', [pid, child])).toBe(2)
    await expect.poll(async () => (await find([{ pid, at }, { pid: launcher.pid, at: launchedAt }])).length, { timeout: 5000 }).toBe(0)
  }, 40_000)

  it('waits for a program, gives its code, and ends it', async () => {
    const folder = await makeFiles({})
    // Hidden, to leave the screen alone. The other windows go the same way.
    const quick = await starter.start(command(folder, ['-e', 'setTimeout(() => process.exit(7), 200)']), 'hidden', false)
    expect(await quick.ended).toBe(7)
    const slow = await starter.start(command(folder, ['-e', 'setInterval(() => {}, 1000)']), 'hidden', false)
    await slow.end()
    await slow.ended
    expect(isOpen(slow.pid)).toBe(false)
  }, 20_000)

  it('says what Windows said', async () => {
    const folder = await makeFiles({ 'not.exe': 'this is text' })
    await expect(starter.start({ exe: join(folder, 'gone.exe'), line: '', folder }, 'normal', false)).rejects.toThrow('not there any more')
  })
})

it('knows programs with windows of their own', async () => {
  expect(await subsystemOf(NODE)).toBe(3)
  expect(await subsystemOf(join(process.env.SystemRoot!, 'System32', 'notepad.exe'))).toBe(2)
  expect(await subsystemOf(join(process.env.SystemRoot!, 'win.ini'))).toBeUndefined()
})
