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

/**
 * Masked email for moderators (spec 005 FR-034, research R9): the first character of the local
 * part + `***` + `@domain` (`a***@gmail.com`), for every local-part length, so a short local part
 * is never shown whole (security review L1). `***` when the input is not an email. Never returns
 * the full address. Kept apart from the audit mask `maskEmail` (same output today) so each rule
 * can follow its own spec.
 */
export function maskEmailForModerator(email: string): string {
  const e = normalizeEmail(email);
  const at = e.lastIndexOf('@');
  if (at < 1) return '***';
  return `${e[0]}***${e.slice(at)}`;
}

/** Who reported a sentence, as moderators see it (FR-034): the name, else the masked email. */
export function reporterLabel(displayName: string | null, email: string): string {
  const name = displayName?.trim();
  return name ? name : maskEmailForModerator(email);
}

/**
 * The last saver of a timeline. `email` / `displayName` are NULL when the account no longer
 * exists (the saver ids have no foreign key).
 */
export type TimelineSaver =
  | { kind: 'admin'; email: string | null }
  | { kind: 'moderator'; displayName: string | null; email: string | null };

/**
 * "Last saved by" (FR-034a): moderators see the saver's name ("Moderator" without one) or
 * "Admin", never an email; the admin sees a moderator's full email, or "Admin". `null` = never
 * saved.
 */
export function savedByLabel(actor: TimelineSaver | null, viewer: 'moderator' | 'admin'): string | null {
  if (!actor) return null;
  if (actor.kind === 'admin') return 'Admin';
  if (viewer === 'admin') return actor.email ?? 'Moderator';
  return actor.displayName?.trim() || 'Moderator';
}
