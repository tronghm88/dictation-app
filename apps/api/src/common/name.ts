/**
 * The learner's chosen name (fast 20261219-113633, `LearnerName` in packages/contracts/openapi.yaml):
 * ASCII letters, digits and single spaces between words, 1–30 characters after trimming.
 * Used in request schemas for sign-up and `PATCH /me/settings`.
 */
export const NAME_SCHEMA = {
  type: 'string',
  minLength: 1,
  maxLength: 30,
  pattern: '^[A-Za-z0-9]+( [A-Za-z0-9]+)*$',
} as const;

/** Trims `name` in a request body before validation, so "  Windy " is stored as "Windy". */
export function trimName(body: unknown): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const b = body as Record<string, unknown>;
  return typeof b.name === 'string' ? { ...b, name: b.name.trim() } : body;
}
