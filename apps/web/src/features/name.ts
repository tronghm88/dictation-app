/**
 * The learner's chosen name (fast 20261219-113633, `LearnerName` in packages/contracts/openapi.yaml):
 * ASCII letters, digits and single spaces between words, 1–30 characters after trimming.
 */
const NAME_PATTERN = /^[A-Za-z0-9]+( [A-Za-z0-9]+)*$/;
const MAX_NAME = 30;

export const NAME_RULE = 'Tên chỉ gồm chữ cái không dấu, số và dấu cách, dài 1–30 ký tự.';

/** The trimmed name when it follows the rule, otherwise null. */
export function validName(raw: string): string | null {
  const name = raw.trim();
  return name.length <= MAX_NAME && NAME_PATTERN.test(name) ? name : null;
}
