import { describe, expect, it } from 'vitest'
import { readClip, SteamClips } from './steam-clips'

const answer = (...trailers: object[]) => ({ response: { store_items: [{ trailers: { highlights: trailers } }] } })
const trailer = (name: string, more = {}) => ({ all_ages: true, microtrailer: [{ filename: `1/2/${name}/microtrailer.mp4` }, { filename: `1/2/${name}/microtrailer.webm` }], ...more })
const address = (name: string) => `https://video.akamai.steamstatic.com/store_trailers/1/2/${name}/microtrailer.webm`

describe('clips from trailers', () => {
  it('takes the first one that is for all ages', () => {
    expect(readClip(answer(trailer('a'), trailer('b')))).toBe(address('a'))
    expect(readClip(answer(trailer('a', { all_ages: false }), trailer('b')))).toBe(address('b'))
    expect(readClip(answer(trailer('a', { all_ages: false })))).toBe(address('a'))
  })

  it.each([[undefined], [{}], [answer()], [answer({ microtrailer: 'x' })], [answer({ microtrailer: [{ filename: '../../evil/microtrailer.webm' }] })], [answer({ microtrailer: [{ filename: '//evil.example/microtrailer.webm' }] })]])('gives none for %j', (data) => {
    expect(readClip(data)).toBeUndefined()
  })

  it('asks once for each game, and again after a failure', async () => {
    let asked = 0
    let offline = true
    const clips = new SteamClips({ run: async () => '', sleep: async () => undefined, fetch: async () => {
      asked++
      if (offline) throw new Error('offline')
      return Response.json(answer(trailer('a')))
    } })
    expect(await clips.find('1')).toBeUndefined()
    offline = false
    expect([await clips.find('1'), await clips.find('1')]).toEqual([address('a'), address('a')])
    expect(asked).toBe(2)
  })
})
