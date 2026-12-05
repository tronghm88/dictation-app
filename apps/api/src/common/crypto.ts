import { createHash, randomBytes } from 'node:crypto';

/** Opaque random token, base64url. 32 bytes = 256 bits (research R5). */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/** SHA-256 hex digest. Tokens are stored only as this hash. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}
