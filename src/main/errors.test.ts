import { expect, test } from 'vitest'
import { describeError } from './errors'

const JWT = 'eyJ0eXAiOiJKV1QifQ.eyJzdWIiOiI3NjU2MSJ9.c2ln'

test.each([
  ['a Steam token', `failed with ${JWT}`],
  ['a token in an address', `GET https://api.steampowered.com/x/?access_token=${JWT} failed`],
  ['a Steam cookie', `cookie steamLoginSecure=76561197960287930%7C%7C${JWT}; path=/`],
  ['a cookie value alone', `value 76561197960287930%7C%7C${JWT}`],
  ['an Epic token', `Sorry the refresh token 'eg1~${JWT}' is invalid`],
  ['a short Epic token', `token eg1~eyJhb.c2ln was refused`],
  ['an authorization header', `sent Authorization: bearer eg1~${JWT}`],
  ['a code in JSON', '{"authorizationCode":"c2ln1234","sid":null}'],
  ['a code in an address without a scheme', 'localhost/launcher/authorized?code=c2ln1234'],
  ['a Web API key', 'key c2ln c2ln0123456789abcdef0123456789abcd'.replace('c2ln ', '')]
])('removes %s', (_, message) => {
  expect(describeError(new Error(message))).not.toMatch(/eyJ|c2ln|7656\d/i)
})

test('leaves ordinary messages alone', () => {
  const message = 'The store answered with status code: 503.'
  expect(describeError(new Error(message))).toBe(message)
})
