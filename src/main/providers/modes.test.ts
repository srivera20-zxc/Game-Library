import { expect, test } from 'vitest'
import { epicModes, steamModes, steamVr, xboxModes } from './modes'

test.each<[string, unknown[], string[] | undefined]>([
  ['Hollow Knight', [2], ['single']],
  ['Counter-Strike 2', [1, 27], ['multiplayer']],
  ['Stardew Valley', [2, 1, 9, 38, 48, 39, 24], ['single', 'multiplayer', 'coop', 'couch']],
  ['The Elder Scrolls Online', [1, 20, 49, 36, 9, 38], ['multiplayer', 'coop']],
  ['a game with only split screen PvP', [37], ['multiplayer', 'couch']],
  ['a page that lists none', [], undefined],
  ['numbers that are not about players', [22, 28, '2', null], undefined]
])('Steam: %s', (_name, ids, modes) => expect(steamModes(ids)).toEqual(modes))

test.each<[string[], string[] | undefined]>([
  [['SinglePlayer', 'Capability4k'], ['single']],
  [['XblCrossPlatformMultiPlayer'], ['multiplayer']],
  [['OnlineMultiplayerWithGold', 'SinglePlayer'], ['single', 'multiplayer']],
  [['XblOnlineCoop', 'CrossPlatformCoOp'], ['multiplayer', 'coop']],
  [['XblLocalCoop'], ['multiplayer', 'coop', 'couch']],
  [['LocalMultiplayer'], ['multiplayer', 'couch']],
  [['SharedSplitScreen'], ['multiplayer', 'couch']],
  [['XboxLiveCrossGenMP', 'XblPresence', 'BroadcastSupport'], undefined]
])('Xbox: %j', (attributes, modes) => expect(xboxModes(attributes)).toEqual(modes))

test.each<[string[], string[] | undefined]>([
  [['Controller Support', 'Single Player'], ['single']],
  [['Co-op', 'Online Multiplayer'], ['multiplayer', 'coop']],
  [['Local Multiplayer'], ['multiplayer', 'couch']],
  // God of War has this tag.
  [['Competitive', 'Single Player'], ['single']],
  [['Controller Support', 'Cross Platform'], undefined]
])('Epic: %j', (features, modes) => expect(epicModes(features)).toEqual(modes))

test.each([
  ['Half-Life: Alyx', [2, 22, 52, 54, 31], 'only'],
  ["No Man's Sky", [2, 1, 22, 52, 53], 'supported'],
  ['the older category alone', [2, 31], 'supported'],
  ['Cyberpunk 2077', [2, 22, 29], 'none'],
  ['no categories', [], undefined]
])('Steam VR: %s', (_name, ids, vr) => expect(steamVr(ids)).toBe(vr))
