import { describe, expect, it } from 'vitest';
import { SHORTCUTS, shortcutFor, targetKind } from './shortcuts';
import type { KeyLike } from './shortcuts';

const key = (over: Partial<KeyLike>): KeyLike => ({
  key: '',
  code: '',
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  isComposing: false,
  ...over,
});

describe('shortcutFor (FR-025, FR-045, T077)', () => {
  it('Tab replays and Shift+Tab replays slowly, except in a text field or a form', () => {
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab' }), 'answer')).toBe('replay');
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab', shiftKey: true }), 'answer')).toBe('replaySlow');
    // Anywhere else on the page too (#20261223-131105).
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab' }), 'control')).toBe('replay');
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab' }), 'neutral')).toBe('replay');
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab', shiftKey: true }), 'control')).toBe('replaySlow');
    // Forms and text fields keep the normal Tab.
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab' }), 'text')).toBeNull();
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab' }), 'form')).toBeNull();
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter' }), 'form')).toBeNull();
  });

  it('Enter checks; Shift+Enter is a new line', () => {
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter' }), 'answer')).toBe('check');
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter' }), 'neutral')).toBe('check');
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter', shiftKey: true }), 'answer')).toBeNull();
    // Buttons and other fields keep their own Enter behaviour.
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter' }), 'control')).toBeNull();
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter' }), 'text')).toBeNull();
  });

  it('Alt+R replays the range; Alt+↑ / Alt+↓ go to the previous / next sentence', () => {
    // `code` is used because Option+R types "®" on macOS.
    expect(shortcutFor(key({ key: '®', code: 'KeyR', altKey: true }), 'answer')).toBe('replayRange');
    expect(shortcutFor(key({ key: 'ArrowUp', code: 'ArrowUp', altKey: true }), 'control')).toBe('previous');
    expect(shortcutFor(key({ key: 'ArrowDown', code: 'ArrowDown', altKey: true }), 'neutral')).toBe('next');
    expect(shortcutFor(key({ key: 'r', code: 'KeyR', altKey: true }), 'text')).toBeNull();
  });

  it('Alt+1 … Alt+9 pick a 2-second range; Alt+0 resets it (#20261223-104558)', () => {
    // `code` is used because Option+digit types "¡™£…" on macOS.
    expect(shortcutFor(key({ key: '¡', code: 'Digit1', altKey: true }), 'answer')).toBe('range1');
    expect(shortcutFor(key({ key: '9', code: 'Digit9', altKey: true }), 'neutral')).toBe('range9');
    expect(shortcutFor(key({ key: 'º', code: 'Digit0', altKey: true }), 'control')).toBe('resetRange');
    // Not in other text fields, and plain digits are typed as usual.
    expect(shortcutFor(key({ key: '2', code: 'Digit2', altKey: true }), 'text')).toBeNull();
    expect(shortcutFor(key({ key: '2', code: 'Digit2' }), 'answer')).toBeNull();
    expect(shortcutFor(key({ key: '2', code: 'Digit2', altKey: true, ctrlKey: true }), 'answer')).toBeNull();
  });

  it('lists the range shortcuts in the help panel (#20261223-104558)', () => {
    expect(SHORTCUTS.map((s) => s.keys)).toEqual(expect.arrayContaining(['Alt+1…9', 'Alt+0']));
  });

  it('Escape leaves the answer box', () => {
    expect(shortcutFor(key({ key: 'Escape', code: 'Escape' }), 'answer')).toBe('leaveAnswer');
    expect(shortcutFor(key({ key: 'Escape', code: 'Escape' }), 'neutral')).toBeNull();
  });

  it('ignores keys while an input method is composing and keys with Ctrl/Meta', () => {
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter', isComposing: true }), 'answer')).toBeNull();
    expect(shortcutFor(key({ key: 'Tab', code: 'Tab', ctrlKey: true }), 'answer')).toBeNull();
    expect(shortcutFor(key({ key: 'Enter', code: 'Enter', metaKey: true }), 'answer')).toBeNull();
  });
});

describe('targetKind', () => {
  it('classifies the focused element', () => {
    const answer = document.createElement('textarea');
    answer.dataset.dictationAnswer = 'true';
    expect(targetKind(answer)).toBe('answer');
    expect(targetKind(document.createElement('textarea'))).toBe('text');
    expect(targetKind(document.createElement('input'))).toBe('text');
    expect(targetKind(document.createElement('select'))).toBe('text');
    expect(targetKind(document.createElement('button'))).toBe('control');
    const slider = document.createElement('div');
    slider.setAttribute('role', 'slider');
    expect(targetKind(slider)).toBe('control');
    const form = document.createElement('form');
    const submit = form.appendChild(document.createElement('button'));
    expect(targetKind(submit)).toBe('form');
    expect(targetKind(document.body)).toBe('neutral');
    expect(targetKind(null)).toBe('neutral');
  });
});

describe('SHORTCUTS help list', () => {
  it('lists every action with its keys in Vietnamese', () => {
    expect(SHORTCUTS.map((s) => [s.label, s.keys])).toEqual([
      ['Nghe lại câu (tốc độ chính)', 'Tab'],
      ['Nghe ở tốc độ phụ', 'Shift+Tab'],
      ['Nghe đoạn đã chọn', 'Alt+R'],
      ['Chọn và nghe đoạn 2 giây thứ 1…9', 'Alt+1…9'],
      ['Chọn lại cả câu', 'Alt+0'],
      ['Kiểm tra / Tiếp theo', 'Enter'],
      ['Xuống dòng', 'Shift+Enter'],
      ['Câu trước', 'Alt+↑'],
      ['Câu sau', 'Alt+↓'],
      ['Rời ô nhập', 'Esc'],
    ]);
  });
});
