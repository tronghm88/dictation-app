import { OAuth2Client } from 'google-auth-library';

/** Test-only client id; no real Google project. */
export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';

export interface Claims {
  sub: string;
  email: string;
  email_verified?: boolean;
  hd?: string;
  name?: string;
}

/**
 * Replaces Google's signature check: the "credential" is a key of `tokens`. An unknown key, or an
 * audience other than the test client id, fails as a forged or foreign token does.
 */
export function stubGoogle(tokens: Record<string, Claims>): jest.SpyInstance {
  const spy = jest.spyOn(OAuth2Client.prototype, 'verifyIdToken') as unknown as jest.SpyInstance;
  spy.mockImplementation(async (options: { idToken: string; audience: string }) => {
    const claims = tokens[options.idToken];
    if (!claims || options.audience !== GOOGLE_CLIENT_ID) throw new Error('Invalid token signature');
    return { getPayload: () => ({ email_verified: true, ...claims }) };
  });
  return spy;
}
