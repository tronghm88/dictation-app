import { Injectable, Logger } from '@nestjs/common';
import { OAuth2Client, type TokenPayload } from 'google-auth-library';
import { normalizeEmail } from './email';

export interface GoogleIdentity {
  /** Google's stable user id; never reused. */
  sub: string;
  email: string;
  /** Google runs the mailbox (Gmail or Workspace), so the address proves who the person is. */
  authoritative: boolean;
  name: string | null;
}

/**
 * Checks an ID token of Google Identity Services. The library verifies signature, audience,
 * issuer and expiry; an email that Google has not verified is refused here. The token is never
 * logged.
 */
@Injectable()
export class GoogleVerifier {
  private readonly log = new Logger(GoogleVerifier.name);
  private readonly client = new OAuth2Client();

  async verify(credential: string, clientId: string): Promise<GoogleIdentity | null> {
    let payload: TokenPayload | undefined;
    try {
      payload = (await this.client.verifyIdToken({ idToken: credential, audience: clientId })).getPayload();
    } catch (err) {
      // the error class only: the message of the library can contain the token
      this.log.warn(`Google ID token refused (${err instanceof Error ? err.constructor.name : 'unknown'})`);
      return null;
    }
    if (!payload?.sub || !payload.email || payload.email_verified !== true) return null;
    const email = normalizeEmail(payload.email);
    return {
      sub: payload.sub,
      email,
      authoritative: email.endsWith('@gmail.com') || Boolean(payload.hd),
      name: payload.name ?? null,
    };
  }
}
