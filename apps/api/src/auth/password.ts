import argon2 from 'argon2';

/** Argon2id with the library defaults (64 MiB memory, 3 passes, 4 lanes). */
const OPTIONS = { type: argon2.argon2id } as const;

export function hashPassword(plain: string): Promise<string> {
  return argon2.hash(plain, OPTIONS);
}

export async function verifyPassword(hash: string, plain: string): Promise<boolean> {
  // `!` (no password set) must cost the same as a wrong password, or the time gives it away
  if (!hash.startsWith('$argon2')) {
    await burnPasswordCheck(plain);
    return false;
  }
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/** Spends the same time as a real check when the email is unknown (no user enumeration by timing). */
export async function burnPasswordCheck(plain: string): Promise<void> {
  dummyHash ??= hashPassword('dummy-password-for-timing-only');
  await verifyPassword(await dummyHash, plain);
}
