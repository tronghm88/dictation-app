/** Languages of the reports (FR-066c). */
export const LOCALES = ['vi', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

/** The learner's language in the raw `users.settings` JSON; `vi` when it is missing or not valid. */
export function localeOf(settings: unknown): Locale {
  const value = typeof settings === 'object' && settings !== null && 'locale' in settings ? settings.locale : undefined;
  return LOCALES.find((l) => l === value) ?? 'vi';
}
