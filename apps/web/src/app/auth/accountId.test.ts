import { describe, expect, it } from 'vitest';
import { accountIdOf } from './accountId';

const b64 = (value: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const token = (payload: unknown) => `${b64({ alg: 'HS256' })}.${b64(payload)}.sig`;

/** Spec 008 research R6: the account of the local recordings. */
describe('accountIdOf', () => {
  it('reads the `sub` claim of the access token', () => {
    expect(accountIdOf(token({ typ: 'access', sub: '0193-abc' }))).toBe('0193-abc');
    // a payload whose base64url form needs `-`, `_` and padding
    expect(accountIdOf(token({ sub: 'x', name: '~~~???>>>' }))).toBe('x');
  });

  it.each([
    ['no token', null],
    ['not a JWT', 'tok'],
    ['a payload that is not base64', 'a.%%%.c'],
    ['a payload that is not JSON', `a.${btoa('nope')}.c`],
    ['no sub', token({ typ: 'access' })],
    ['an empty sub', token({ sub: '' })],
    ['a sub that is not text', token({ sub: 5 })],
  ])('gives null for %s', (_name, value) => {
    expect(accountIdOf(value)).toBeNull();
  });
});
