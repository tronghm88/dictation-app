/** Emails are stored trimmed and lower-case (spec 003 FR-003). `users.email` is citext as well. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Masked form for audit rows and CLI output (spec 003 R7): first letter + `***` + `@domain`.
 * Never returns the full address.
 */
export function maskEmail(email: string): string {
  const e = normalizeEmail(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return '***';
  return `${e[0]}***${e.slice(at)}`;
}
