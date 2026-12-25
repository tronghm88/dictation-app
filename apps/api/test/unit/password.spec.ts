import argon2 from 'argon2';
import { verifyPassword } from '../../src/auth/password';

/** Fast change 20261225-074000: Google-only accounts have the password hash `!`. */
describe('verifyPassword with no password set', () => {
  it('takes as long as a real check, so the time does not show which accounts have none', async () => {
    const verify = jest.spyOn(argon2, 'verify');
    await expect(verifyPassword('!', 'any password')).resolves.toBe(false);
    expect(verify.mock.calls.map(([hash]) => String(hash).slice(0, 7))).toContain('$argon2');
    verify.mockRestore();
  });
});
