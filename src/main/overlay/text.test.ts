import { describe, expect, it } from 'vitest'
import { DEFAULT_LOOK, DEFAULT_OVERLAY, EXAMPLE, showOnly, type OverlayConfig, type OverlayLook, type Sample } from '../../shared/overlay'
import { writeText } from './text'

const config = (look: Partial<OverlayLook> = {}, more: Partial<OverlayConfig> = {}): OverlayConfig =>
  ({ ...DEFAULT_OVERLAY, groups: showOnly(DEFAULT_OVERLAY.groups, { fps: ['fps'], gpu: ['gpu', 'gpuTemp'] }), ...more, look: { ...DEFAULT_LOOK, ...look } })
/** Without RivaTuner's codes. */
const words = (text: string): string => text.replace(/<[^>]*>|\x08/g, '').replace(/ +/g, ' ').trim()

describe('writeText', () => {
  it('writes the groups with their titles, units and colours', () => {
    const text = writeText(config(), EXAMPLE)
    expect(words(text)).toBe('FPS: 118 | GPU: 92% 66°C')
    expect(text).toContain('<C=FF7FD1AE>FPS:<C>')
    expect(text).toContain('<C=FFFFFFFF>118<C>')
    expect(text).toContain('<C=990B0D10><B=0,0,R4>\b<C>')
  })

  it('counts in the real pixels of the display, and moves inwards from every side', () => {
    const at = (spot: OverlayConfig['spot']) => /^(<P\d>(?:<M=[^>]*>)?)<L0><S=(\d+)px>/.exec(writeText(config({}, { spot, marginX: 10, marginY: 20 }), EXAMPLE, 1.5))!.slice(1)
    expect([at('topLeft'), at('top'), at('right'), at('bottomRight')]).toEqual([['<P0><M=15,30,-15,-30>', '20'], ['<P1><M=0,30,0,-30>', '20'], ['<P5><M=-15,0,15,0>', '20'], ['<P8><M=-15,-30,15,30>', '20']])
    expect(writeText(config(), EXAMPLE)).not.toContain('<M=')
  })

  it('names no font, because RivaTuner would hold the game up at every change of the line', () => {
    expect(writeText(config(), EXAMPLE)).not.toContain('<FNT')
  })

  it('leaves out what has nothing to show, and marks an estimate', () => {
    const groups = showOnly(DEFAULT_OVERLAY.groups, { fps: ['fps', 'real'], latency: ['latency'], cpu: ['cpuTemp'] })
    const sample: Sample = { values: { fps: 60, latency: 21 }, latencyEstimated: true }
    expect(words(writeText(config({}, { groups }), sample))).toBe('FPS: 60 | LAT: ~21ms')
    expect(words(writeText(config({}, { groups }), { values: { fps: 60, real: 30 }, generating: true }))).toBe('FPS: 60 real 30 | LAT: -')
    expect(writeText(config({}, { groups: showOnly(groups, { cpu: ['cpuTemp'] }) }), sample)).toBe('')
  })

  it('warns in colour, and keeps the place of digits that are not there', () => {
    const text = writeText(config({ opacity: 0 }), { values: { fps: 27, gpu: 100, gpuTemp: 66 } })
    expect(text).toContain('<C=FFFF6B61>  27<C>')
    expect(text).not.toContain('<B=')
    const memory = showOnly(DEFAULT_OVERLAY.groups, { ram: ['memory'] })
    expect(writeText(config({}, { groups: memory }), { values: { memory: 28.64 } })).toContain('>28.6<')
    expect(writeText(config({}, { groups: memory }), { values: { memory: 9.5 } })).toContain('>  9.5<')
    expect(writeText(config({ warn: false }), { values: { fps: 27 } })).not.toContain('FF6B61')
  })

  it('puts each group on its own line when asked, and uses only letters that RivaTuner knows', () => {
    expect(writeText(config({}, { stacked: true }), EXAMPLE).split('\n')).toHaveLength(2)
    const everything = writeText({ ...DEFAULT_OVERLAY, groups: DEFAULT_OVERLAY.groups.map((group) => ({ ...group, show: group.id === 'time' ? ['time', 'session'] : group.show })) }, EXAMPLE)
    expect(everything).toMatch(/^[\x08\n\x20-\x7e°]*$/)
    expect(words(everything)).toMatch(/- 1h 23m$/)
  })
})
