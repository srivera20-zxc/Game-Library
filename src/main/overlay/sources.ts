import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { readdir } from 'node:fs/promises'
import { cpus, freemem, totalmem } from 'node:os'
import { win32 } from 'node:path'
import { createInterface } from 'node:readline'

/** Each source is a separate program that runs only while the overlay is on. None of them opens the game or loads anything into it. */
export interface Source {
  /** Ends the program. */
  stop(): Promise<void>
}

const SYSTEM = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
/** Windows keeps one recording for each name. A copy that crashed leaves its own behind, and this name finds it again. */
const SESSION = 'GameLibraryOverlay'

function lines(child: ChildProcess, onLine: (line: string) => void): void {
  if (!child.stdout) return
  child.stdout.setEncoding('latin1')
  createInterface({ input: child.stdout }).on('line', onLine)
}

const ended = (child: ChildProcess): Promise<void> =>
  child.exitCode !== null || child.signalCode !== null || child.pid === undefined ? Promise.resolve() : new Promise((resolve) => child.once('exit', () => resolve()))

/** PresentMon, by Intel, comes with RivaTuner Statistics Server. Returns the newest one here. */
export async function findPresentMon(programFiles = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'): Promise<string | undefined> {
  const folder = win32.join(programFiles, 'RivaTuner Statistics Server\\Plugins\\Client\\PresentMonDataProvider')
  const names = await readdir(folder).catch(() => [])
  // Only Intel's own builds. Others there have a word after `x64`.
  const best = names.filter((name) => /^PresentMon-2\.\d+\.\d+-x64\.exe$/i.test(name)).sort(new Intl.Collator('en', { numeric: true }).compare).at(-1)
  return best && win32.join(folder, best)
}

export function watchFrames(program: string, onLine: (line: string) => void, onEnd: () => void): Source {
  const child = spawn(program, ['--output_stdout', '--no_console_stats', '--exclude_dropped', '--session_name', SESSION, '--stop_existing_session'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  let stopping = false
  const end = (): void => { if (!stopping) onEnd() }
  child.once('error', end)
  child.once('exit', end)
  // It writes plain or wide text, depending on where the text goes.
  lines(child, (line) => onLine(line.replace(/[\0\xFE\xFF]/g, '')))
  return {
    async stop() {
      stopping = true
      // Killing it would leave the recording on in Windows, so ask for the recording to end. PresentMon then ends itself.
      await new Promise<void>((resolve) => execFile(program, ['--session_name', SESSION, '--terminate_existing_session'], { windowsHide: true, timeout: 3000 }, () => resolve()))
      const timer = setTimeout(() => child.kill(), 2000)
      await ended(child)
      clearTimeout(timer)
    }
  }
}

export interface GpuReading {
  use?: number
  temperature?: number
  power?: number
  clock?: number
  memoryMb?: number
  fan?: number
}

const GPU_FIELDS = 'utilization.gpu,temperature.gpu,power.draw,clocks.gr,memory.used,fan.speed'

/** One line of nvidia-smi. What a card cannot tell comes as `[N/A]`. */
export function parseGpu(line: string): GpuReading | undefined {
  const cells = line.split(',').map((cell) => Number.parseFloat(cell))
  if (cells.length !== 6 || cells.every(Number.isNaN)) return undefined
  const [use, temperature, power, clock, memoryMb, fan] = cells.map((value) => (Number.isFinite(value) ? value : undefined))
  return { use, temperature, power, clock, memoryMb, fan }
}

/** nvidia-smi comes with the NVIDIA driver. */
export function watchGpu(onReading: (reading: GpuReading) => void): Source {
  const child = spawn(win32.join(SYSTEM, 'nvidia-smi.exe'), ['--id=0', `--query-gpu=${GPU_FIELDS}`, '--format=csv,noheader,nounits', '--loop-ms=1000'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  child.once('error', () => undefined)
  lines(child, (line) => {
    const reading = parseGpu(line)
    if (reading) onReading(reading)
  })
  return { stop: async () => void child.kill() }
}

export interface FrontWindow {
  pid: number
  /** It fills its display. */
  full: boolean
  /** In real pixels. */
  x: number
  y: number
  width: number
  height: number
}

/**
 * Says once a second which window is in front, and how hot the processor is. It ends when nobody reads it any more.
 *
 * Windows gives no processor temperature to normal programs. MSI Afterburner reads it with its own driver and shares it in memory
 * that any program may read (MAHMSharedMemory.h in its SDK). It is opened anew each time, so that it goes away with Afterburner.
 */
const FRONT_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -ReferencedAssemblies System.Core -TypeDefinition @'
using System;
using System.Globalization;
using System.IO.MemoryMappedFiles;
using System.Runtime.InteropServices;
public static class Front {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] struct Info { public int Size; public Rect Screen, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr window, uint flags);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr monitor, ref Info info);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  public static string Look() {
    var window = GetForegroundWindow();
    uint pid; Rect r; var info = new Info { Size = Marshal.SizeOf(typeof(Info)) };
    if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out pid) == 0 || !GetWindowRect(window, out r) || !GetMonitorInfo(MonitorFromWindow(window, 2), ref info)) return "-";
    var s = info.Screen;
    bool full = r.L <= s.L && r.T <= s.T && r.R >= s.R && r.B >= s.B;
    return pid + " " + (full ? 1 : 0) + " " + r.L + " " + r.T + " " + (r.R - r.L) + " " + (r.B - r.T);
  }
  public static string Heat() {
    try {
      using (var file = MemoryMappedFile.OpenExisting("MAHMSharedMemory", MemoryMappedFileRights.Read))
      using (var view = file.CreateViewAccessor(0, 0, MemoryMappedFileAccess.Read)) {
        if (view.ReadUInt32(0) != 0x4D41484D) return "cpu -";
        long head = view.ReadUInt32(8), count = view.ReadUInt32(12), size = view.ReadUInt32(16);
        float hottest = float.NaN;
        for (long i = 0; i < count; i++) {
          long at = head + i * size;
          if (view.ReadUInt32(at + 1320) != 0x80) continue;
          float heat = view.ReadSingle(at + 1300);
          if (!(heat > 0 && heat < 300)) continue;
          // The unit is text, for example °C.
          if (view.ReadByte(at + 260) == 'F' || view.ReadByte(at + 261) == 'F') heat = (heat - 32) / 1.8f;
          // The whole processor comes with this number. The others are its cores.
          if (view.ReadUInt32(at + 1316) == 0xFFFFFFFF) { hottest = heat; break; }
          if (!(heat <= hottest)) hottest = heat;
        }
        return float.IsNaN(hottest) ? "cpu -" : "cpu " + hottest.ToString("0.0", CultureInfo.InvariantCulture);
      }
    } catch (Exception) { return "cpu -"; }
  }
}
'@
[void][Front]::SetProcessDpiAwarenessContext([IntPtr](-4))
while ($true) {
  [Console]::Out.WriteLine([Front]::Look())
  [Console]::Out.WriteLine([Front]::Heat())
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 1000
}
`

export function parseFront(line: string): FrontWindow | undefined {
  const cells = line.trim().split(' ').map(Number)
  if (cells.length !== 6 || !cells.every(Number.isInteger)) return undefined
  const [pid, full, x, y, width, height] = cells as [number, number, number, number, number, number]
  return { pid, full: full === 1, x, y, width, height }
}

/** `false`: the line is about something else. Undefined: nothing shares a temperature. */
export function parseHeat(line: string): number | undefined | false {
  if (!line.startsWith('cpu ')) return false
  const heat = Number.parseFloat(line.slice(4))
  return Number.isFinite(heat) ? heat : undefined
}

export function watchFront(onFront: (front: FrontWindow | undefined) => void, onHeat: (cpu: number | undefined) => void): Source {
  const child = spawn(win32.join(SYSTEM, 'WindowsPowerShell\\v1.0\\powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', FRONT_SCRIPT], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
  child.once('error', () => undefined)
  lines(child, (line) => {
    const heat = parseHeat(line)
    if (heat === false) onFront(parseFront(line))
    else onHeat(heat)
  })
  return { stop: async () => void child.kill() }
}

type Ticks = { idle: number; total: number }[]

/** Between two calls. The first one has nothing to compare with. */
export class PcMeter {
  private last?: Ticks

  constructor(private readonly read: typeof cpus = cpus) {}

  look(): { cpu?: number; cpuCore?: number; memory: number } {
    const now: Ticks = this.read().map(({ times }) => ({ idle: times.idle, total: times.user + times.nice + times.sys + times.idle + times.irq }))
    const before = this.last
    this.last = now
    const memory = { memory: (totalmem() - freemem()) / 2 ** 30 }
    if (!before || before.length !== now.length) return memory
    const busy = now.flatMap(({ idle, total }, i) => {
      const passed = total - before[i]!.total
      return passed > 0 ? [100 * (1 - (idle - before[i]!.idle) / passed)] : []
    })
    if (busy.length === 0) return memory
    return { ...memory, cpu: busy.reduce((sum, one) => sum + one, 0) / busy.length, cpuCore: Math.max(...busy) }
  }
}
