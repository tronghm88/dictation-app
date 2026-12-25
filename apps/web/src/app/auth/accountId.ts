/**
 * The account of the current access token (its `sub` claim), to keep data on this device apart per
 * account (spec 008 FR-012). The signature is not checked: the value only names local records, and
 * the api checks every token it receives. `null` for anything that is not such a token.
 */
export function accountIdOf(token: string | null): string | null {
  const payload = token?.split('.')[1];
  if (!payload) return null;
  try {
    const claims: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    const sub = typeof claims === 'object' && claims !== null && 'sub' in claims ? claims.sub : null;
    return typeof sub === 'string' && sub !== '' ? sub : null;
  } catch {
    return null;
  }
}
