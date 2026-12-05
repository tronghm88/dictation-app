import jwt from 'jsonwebtoken';

const ALGORITHM = 'HS256';

export function signAccessToken(userId: string, secret: string, ttlS: number): string {
  return jwt.sign({ typ: 'access' }, secret, { algorithm: ALGORITHM, subject: userId, expiresIn: ttlS });
}

/** Returns the user id, or null when the token is invalid, expired or not an access token. */
export function verifyAccessToken(token: string, secret: string): string | null {
  try {
    const claims = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
    if (typeof claims !== 'object' || claims.typ !== 'access' || typeof claims.sub !== 'string') return null;
    return claims.sub;
  } catch {
    return null;
  }
}
