// Notebook data shared by the lesson vocabulary panel, the notebook page and flashcards (US4).

export const notebookQueryKey = ['notebook'] as const;
export const dueCardsQueryKey = ['cards', 'due'] as const;

const dateFormat = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** "11/12/2026", or null for a missing or invalid date. */
export function formatDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : dateFormat.format(d);
}
