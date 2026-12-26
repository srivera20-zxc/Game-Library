import { expect, test } from 'vitest'
import { indieShare, judgeIndie, type IndieEvidence } from './indie'

test('measures the Indie tag against the strongest tag', () => {
  expect(indieShare([{ id: 1, weight: 1000 }, { id: 492, weight: 700 }])).toBe(0.7)
  expect(indieShare([{ id: 1, weight: 1000 }])).toBe(0)
  expect(indieShare([])).toBe(0)
})

test.each<[string, IndieEvidence, boolean | undefined]>([
  ['Hades', { share: 0.7, companies: ['Supergiant Games'] }, true],
  ['Ori, which players call indie in spite of its publisher', { share: 0.33, companies: ['Moon Studios GmbH', 'Xbox Game Studios'] }, true],
  ['Rocket League, with a few votes and its own word', { share: 0.13, companies: ['Psyonix LLC'], declared: true }, false],
  ['Child of Light', { share: 0.12, companies: ['Ubisoft Montréal', 'Ubisoft'] }, false],
  ['Inscryption, which lacks the tag', { companies: ['Daniel Mullins Games', 'Devolver Digital'], declared: true }, true],
  ['Among Us, which lacks both', { companies: ['Innersloth'], declared: false }, undefined],
  ['a few votes and nothing else', { share: 0.18, companies: ['Someone'] }, undefined],
  ['nothing', {}, undefined],
  ['a name that only contains a large one', { companies: ['Seaside Games', 'Unvalved', 'Teal'] }, undefined]
])('%s', (_name, evidence, indie) => expect(judgeIndie(evidence)).toBe(indie))
