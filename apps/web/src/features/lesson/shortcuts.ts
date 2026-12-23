// Keyboard shortcuts of the dictation page (FR-025, FR-045, prototype v6.2).
// Tab and Shift+Tab only replay (#20261223-131105, product owner's decision): they do not move the
// focus, except inside a text field, a dropdown or a form.

/** A 2-second part of the sentence picked with Alt+1 … Alt+9 (#20261223-104558). */
export type RangeSlot = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type ShortcutAction =
  | 'replay'
  | 'replaySlow'
  | 'replayRange'
  | 'check'
  | 'previous'
  | 'next'
  | 'leaveAnswer'
  | `range${RangeSlot}`
  | 'resetRange';

/** Where the key was pressed. `form` is a button or similar inside a form. */
export type TargetKind = 'answer' | 'text' | 'form' | 'control' | 'neutral';

/** The fields of a KeyboardEvent the matcher reads. */
export interface KeyLike {
  key: string;
  code: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
}

export interface ShortcutHelpItem {
  label: string;
  keys: string;
}

/** Shown in the on-screen help panel, in this order. */
export const SHORTCUTS: readonly ShortcutHelpItem[] = [
  { label: 'Nghe lại câu (tốc độ chính)', keys: 'Tab' },
  { label: 'Nghe ở tốc độ phụ', keys: 'Shift+Tab' },
  { label: 'Nghe đoạn đã chọn', keys: 'Alt+R' },
  { label: 'Chọn và nghe đoạn 2 giây thứ 1…9', keys: 'Alt+1…9' },
  { label: 'Chọn lại cả câu', keys: 'Alt+0' },
  { label: 'Kiểm tra / Tiếp theo', keys: 'Enter' },
  { label: 'Xuống dòng', keys: 'Shift+Enter' },
  { label: 'Câu trước', keys: 'Alt+↑' },
  { label: 'Câu sau', keys: 'Alt+↓' },
  { label: 'Rời ô nhập', keys: 'Esc' },
];

/** Marks the dictation answer box (`data-dictation-answer`). */
export const ANSWER_ATTR = 'data-dictation-answer';

const CONTROL_ROLES = new Set(['slider', 'button', 'link', 'checkbox', 'radio', 'tab', 'menuitem', 'option']);

export function targetKind(el: Element | null): TargetKind {
  if (!el || el === document.body || el === document.documentElement) return 'neutral';
  if (el.hasAttribute(ANSWER_ATTR)) return 'answer';
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select' || (el as HTMLElement).isContentEditable) {
    return 'text';
  }
  if (el.closest('form')) return 'form';
  if (
    tag === 'button' ||
    tag === 'a' ||
    tag === 'summary' ||
    CONTROL_ROLES.has(el.getAttribute('role') ?? '')
  ) {
    return 'control';
  }
  return 'neutral';
}

/** Returns the action for a key press, or `null` to let the browser handle it. */
export function shortcutFor(e: KeyLike, where: TargetKind): ShortcutAction | null {
  if (e.isComposing || e.ctrlKey || e.metaKey) return null;

  if (e.altKey) {
    if (where === 'text') return null;
    if (e.code === 'KeyR') return 'replayRange';
    // Number row only; `code`, because Option+digit types "¡™£…" on macOS (#20261223-104558).
    if (e.code === 'Digit0') return 'resetRange';
    const digit = /^Digit([1-9])$/.exec(e.code);
    if (digit) return `range${Number(digit[1]) as RangeSlot}`;
    if (e.key === 'ArrowUp') return 'previous';
    if (e.key === 'ArrowDown') return 'next';
    return null;
  }

  if (e.key === 'Tab') {
    if (where === 'text' || where === 'form') return null;
    return e.shiftKey ? 'replaySlow' : 'replay';
  }
  if (e.key === 'Enter') {
    if (e.shiftKey) return null;
    return where === 'answer' || where === 'neutral' ? 'check' : null;
  }
  if (e.key === 'Escape' && where === 'answer') return 'leaveAnswer';
  return null;
}
