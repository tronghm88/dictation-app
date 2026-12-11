// T084 — hint ladder UI (US3): counter, unlock message, proper-noun chips and the hint panel.
// The panel is presentational: word slots come from `checkAnswer` (contracts/grading-lib.md),
// so the fixtures here are written by hand.
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CheckResult, SlotState, WordSlot } from '@dictation/grading';
import { describe, expect, it, vi } from 'vitest';
import { HintPanel, HintRow, REPLAY_LEVEL_COLORS, UNLOCK_MESSAGE } from './HintPanel';
import type { HintLevel } from './HintPanel';

// "Maria was the only person who believed the strange story about the captain's ship."
// One slot per original word (owner decision 2026-12-10).
const WORDS = [
  'Maria',
  'was',
  'the',
  'only',
  'person',
  'who',
  'believed',
  'the',
  'strange',
  'story',
  'about',
  'the',
  "captain's",
  'ship',
];
const AFTER: Record<number, string> = { 13: '.' };

/** A slot of word `i` of WORDS with its frame (punctuation and length). */
const at = (i: number, state: SlotState): WordSlot => ({
  ...state,
  before: '',
  after: AFTER[i] ?? '',
  length: [...(WORDS[i] ?? '')].length,
});
const empty = (): WordSlot[] => WORDS.map((_, i) => at(i, { kind: 'empty' }));

function result(slots: WordSlot[], over: Partial<CheckResult> = {}): CheckResult {
  return { isExactMatch: false, slots, extras: [], accuracy: 0, words: [], ...over };
}

function renderPanel(level: HintLevel, slots: WordSlot[], over: Partial<CheckResult> = {}, stale = false) {
  const onReveal = vi.fn();
  const view = render(<HintPanel level={level} result={result(slots, over)} stale={stale} onReveal={onReveal} />);
  return { onReveal, ...view };
}

const panel = () => screen.getByTestId('hint-panel');
const slot = (i: number) => {
  const el = panel().querySelector(`[data-slot-index="${i}"]`);
  if (!el) throw new Error(`no slot ${i}`);
  return el as HTMLElement;
};

/** Words that would tell the learner about thresholds, levels or progress (FR-042, FR-044). */
const FORBIDDEN =
  /bậc|level|mốc|Gõ tự do|Khung từ|Từ bất kỳ vị trí|Chữ cái đầu|Xem đáp án|còn \d|\d+\s*%|\/\s*(5|8|11|14)\b/i;

describe('HintRow (T084)', () => {
  it('shows "nghe lại N lần / kiểm tra Y lần" with both numbers in bold', () => {
    render(<HintRow properNouns={[]} replays={7} submits={2} level={1} unlocked={false} />);
    const counts = screen.getByTestId('attempt-counts');
    expect(counts).toHaveTextContent('nghe lại 7 lần / kiểm tra 2 lần');
    const bold = counts.querySelectorAll('b');
    expect([...bold].map((b) => b.textContent)).toEqual(['7', '2']);
  });

  it.each([0, 1, 2, 3, 4] as const)('colours the replay number for level %i', (level) => {
    render(<HintRow properNouns={[]} replays={3} submits={0} level={level} unlocked={false} />);
    const [replays, checks] = screen.getByTestId('attempt-counts').querySelectorAll('b');
    expect(replays).toHaveStyle({ color: REPLAY_LEVEL_COLORS[level] });
    // Only the replay number changes colour.
    expect(checks?.getAttribute('style')).toBeNull();
  });

  it('uses five different colours, one per level', () => {
    expect(new Set(REPLAY_LEVEL_COLORS).size).toBe(5);
  });

  it('shows proper-noun chips from level 0, or a short note when there are none (H-09)', () => {
    const { rerender } = render(
      <HintRow properNouns={['Whitmore', 'Lisbon']} replays={0} submits={0} level={0} unlocked={false} />,
    );
    const chips = screen.getByRole('list', { name: 'Gợi ý tên riêng' });
    expect(within(chips).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Whitmore', 'Lisbon']);
    rerender(<HintRow properNouns={[]} replays={0} submits={0} level={0} unlocked={false} />);
    expect(screen.queryByRole('list', { name: 'Gợi ý tên riêng' })).toBeNull();
    expect(screen.getByText('Không có gợi ý tên riêng cho câu này.')).toBeInTheDocument();
  });

  it('says "Đã mở thêm gợi ý" when a level unlocks, and nothing else about the level', () => {
    const { rerender, container } = render(
      <HintRow properNouns={[]} replays={4} submits={0} level={0} unlocked={false} />,
    );
    expect(screen.queryByText(UNLOCK_MESSAGE)).toBeNull();
    rerender(<HintRow properNouns={[]} replays={5} submits={0} level={1} unlocked />);
    expect(UNLOCK_MESSAGE).toBe('Đã mở thêm gợi ý');
    expect(screen.getByRole('status')).toHaveTextContent(UNLOCK_MESSAGE);
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.queryByRole('meter')).toBeNull();
  });
});

describe('HintPanel (T084)', () => {
  it('shows one placeholder per word with the length of the word (level 1)', () => {
    renderPanel(1, empty());
    expect(slot(0)).toHaveTextContent('_____');
    expect(slot(1)).toHaveTextContent('___');
    expect(slot(12)).toHaveTextContent('_________'); // captain's
    expect(panel().querySelectorAll('[data-slot="empty"]')).toHaveLength(WORDS.length);
  });

  it('draws one slot per original word with its punctuation outside the slot (owner decision 2026-12-10)', () => {
    // "Hi, I'm Doug. I'm 20 and I live in Zambia."
    const doug: [string, string][] = [
      ['Hi', ','], ["I'm", ''], ['Doug', '.'], ["I'm", ''], ['20', ''],
      ['and', ''], ['I', ''], ['live', ''], ['in', ''], ['Zambia', '.'],
    ]; // prettier-ignore
    const slots: WordSlot[] = doug.map(([w, after]) => ({ kind: 'empty', before: '', after, length: [...w].length }));
    slots[2] = { kind: 'correct', word: 'Doug', ordered: true, before: '', after: '.', length: 4 };
    slots[3] = { kind: 'revealed', word: "I'm", before: '', after: '', length: 3 };
    slots[4] = { kind: 'anyPosition', word: '20', before: '', after: '', length: 2 };
    render(<HintPanel level={2} result={result(slots)} stale={false} onReveal={vi.fn()} />);
    expect(panel().querySelectorAll('[data-slot-index]')).toHaveLength(10);
    expect(slot(1)).toHaveTextContent(/^___$/);
    expect(slot(2)).toHaveTextContent(/^Doug$/);
    expect(slot(3)).toHaveTextContent(/^I'm$/);
    expect(slot(4)).toHaveTextContent(/^20$/);
    expect(slot(9).textContent).toBe('______');
    expect(screen.getByTestId('hint-words').textContent).toBe("__, ___ Doug. I'm 20 ___ _ ____ __ ______.");
  });

  it('draws punctuation before a word outside the slot too', () => {
    const slots: WordSlot[] = [
      { kind: 'empty', before: '"', after: ',"', length: 3 },
      { kind: 'correct', word: 'she', ordered: true, before: '', after: ' —', length: 3 },
    ];
    render(<HintPanel level={1} result={result(slots)} stale={false} onReveal={vi.fn()} />);
    expect(slot(0).textContent).toBe('___');
    expect(screen.getByTestId('hint-words').textContent).toBe('"___," she —');
  });

  it('shows the first character of a number word at level 3 and names the slot by its characters', () => {
    const slots: WordSlot[] = [
      { kind: 'empty', before: '', after: '', length: 3 },
      { kind: 'empty', before: '', after: '.', length: 2 },
    ];
    render(<HintPanel level={3} result={result(slots, { firstLetters: ['I', '2'] })} stale={false} onReveal={vi.fn()} />);
    expect(slot(0).textContent).toBe('I__');
    expect(slot(1).textContent).toBe('2_');
    expect(slot(1)).toHaveAccessibleName('Hiện từ số 2 (2 ký tự, bắt đầu bằng "2")');
  });

  it('fills in-order words and leaves later slots as placeholders, never wrong (H-05)', () => {
    const slots = empty();
    slots[0] = at(0, { kind: 'correct', word: 'Maria', ordered: true });
    renderPanel(1, slots);
    expect(slot(0)).toHaveTextContent('Maria');
    expect(slot(0)).toHaveAttribute('data-slot', 'correct');
    for (let i = 1; i < WORDS.length; i++) expect(slot(i)).toHaveAttribute('data-slot', 'empty');
    expect(panel().querySelectorAll('[data-mark="wrong"]')).toHaveLength(0);
  });

  it('marks words found in any position with a dotted underline style (H-07)', () => {
    const slots = empty();
    slots[9] = at(9, { kind: 'anyPosition', word: 'story' });
    slots[13] = at(13, { kind: 'anyPosition', word: 'ship' });
    slots[4] = at(4, { kind: 'anyPosition', word: 'person' });
    slots[2] = at(2, { kind: 'anyPosition', word: 'the' });
    renderPanel(2, slots);
    for (const i of [2, 4, 9, 13]) expect(slot(i)).toHaveAttribute('data-slot', 'anyPosition');
    expect(slot(9)).toHaveTextContent('story');
    expect(slot(7)).toHaveAttribute('data-slot', 'empty');
    expect(slot(11)).toHaveAttribute('data-slot', 'empty');
  });

  it('shows near-miss words in yellow with wrong letters marked and ‸ for missing ones, no correct letters revealed (H-06)', () => {
    const slots = empty();
    // typed "belived" for "believed": one letter missing
    slots[6] = at(6, {
      kind: 'nearMiss',
      typed: 'belived',
      marks: [
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'missing' },
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'ok' },
      ],
    });
    // typed "strenge" for "strange": one wrong letter
    slots[8] = at(8, {
      kind: 'nearMiss',
      typed: 'strenge',
      marks: [
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'wrong' },
        { kind: 'ok' },
        { kind: 'ok' },
        { kind: 'ok' },
      ],
    });
    renderPanel(1, slots);
    expect(slot(6)).toHaveAttribute('data-slot', 'nearMiss');
    expect(slot(6)).toHaveTextContent('beli‸ved');
    expect(slot(8)).toHaveTextContent('strenge');
    const wrong = slot(8).querySelectorAll('[data-mark="wrong"]');
    expect([...wrong].map((m) => m.textContent)).toEqual(['e']);
    expect(slot(6).querySelectorAll('[data-mark="missing"]')).toHaveLength(1);
    // The expected letter "a" of "strange" is never shown.
    expect(slot(8).textContent).not.toContain('a');
  });

  it('shows a wrong word struck through in red over its placeholder; it can still be revealed (#20261211-090000)', async () => {
    const user = userEvent.setup();
    const slots = empty();
    slots[3] = at(3, { kind: 'wrong', typed: 'one' }); // typed "one" for "only"
    const { onReveal } = renderPanel(1, slots);
    const s = slot(3);
    expect(s).toHaveAttribute('data-slot', 'wrong');
    const typed = s.querySelector('[data-wrong-typed]');
    expect(typed?.tagName).toBe('S');
    expect(typed).toHaveTextContent('one');
    expect(s.querySelector('[data-placeholder]')).toHaveTextContent('____');
    expect(s.textContent).not.toMatch(/only/);
    expect(s).toHaveAccessibleName('Hiện từ số 4 (4 ký tự), bạn đã gõ "one"');
    await user.click(s);
    expect(onReveal).toHaveBeenCalledWith(3);
  });

  it('shows extra words between the slots where they were typed, without a placeholder (#20261211-090000)', () => {
    const extras = [
      { afterWord: -1, typed: 'so' },
      { afterWord: 3, typed: 'big' },
      { afterWord: 13, typed: 'today' },
    ];
    renderPanel(1, empty(), { extras });
    const shown = [...panel().querySelectorAll('[data-extra]')];
    expect(shown.map((e) => e.textContent)).toEqual(['so', 'big', 'today']);
    expect(shown.every((e) => e.tagName === 'S' && e.querySelector('[data-placeholder]') === null)).toBe(
      true,
    );
    const before = (a: Element, b: Element) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const [so, big, today] = shown as [Element, Element, Element];
    expect(before(so, slot(0))).toBe(true);
    expect(before(slot(3), big) && before(big, slot(4))).toBe(true);
    expect(before(slot(13), today)).toBe(true);
    expect(panel().querySelectorAll('[data-reveal]')).toHaveLength(WORDS.length);
  });

  it('explains wrong and extra words in the legend (#20261211-090000)', () => {
    renderPanel(1, empty());
    expect(screen.getByRole('tooltip', { hidden: true })).toHaveTextContent(
      'đỏ gạch ngang từ gõ sai: có ____ bên dưới là sai ở ô đó, không có là từ thừa',
    );
  });

  it('shows the legend only as the tooltip of a "(!)" button next to "Gợi ý" (#20261211-160449)', () => {
    renderPanel(1, empty());
    const info = within(panel()).getByRole('button', { name: 'Chú thích màu gợi ý' });
    expect(info).toHaveTextContent('!');
    const tip = screen.getByRole('tooltip', { hidden: true });
    expect(info).toHaveAttribute('aria-describedby', tip.id);
    expect(tip).toHaveTextContent('bấm vào ____ để hiện từ');
    // The tooltip sits in the title row, not under the hint words.
    expect(within(panel()).getByText('Gợi ý').parentElement).toContainElement(tip);
    expect(screen.getByTestId('hint-words').nextElementSibling).toBeNull();
  });

  it('draws a wrong word and its placeholder in one cell; at level 3 its first letter is a small letter before it (#20261211-160449)', () => {
    const slots = empty();
    slots[3] = at(3, { kind: 'wrong', typed: 'one' }); // typed "one" for "only"
    renderPanel(3, slots, { firstLetters: WORDS.map((t) => t.charAt(0)) });
    const s = slot(3);
    const cell = s.querySelector('[data-wrong-cell]');
    expect(cell).not.toBeNull();
    expect(cell?.querySelector('[data-wrong-typed]')).toHaveTextContent('one');
    expect(cell?.querySelector('[data-placeholder]')?.textContent).toBe('____');
    const first = s.querySelector('[data-first-letter]');
    expect(first).toHaveTextContent('o');
    expect(cell?.contains(first ?? null)).toBe(false);
    expect(s).toHaveAccessibleName('Hiện từ số 4 (4 ký tự, bắt đầu bằng "o"), bạn đã gõ "one"');
    // An empty slot keeps its first letter inside the placeholder.
    expect(slot(6)).toHaveTextContent('b_______');
  });

  it('shows the first letter in each placeholder at level 3', () => {
    renderPanel(3, empty(), { firstLetters: WORDS.map((t) => t.charAt(0)) });
    expect(slot(0)).toHaveTextContent('M____');
    expect(slot(6)).toHaveTextContent('b_______');
  });

  it('hovering a placeholder keeps its dashes (the eye icon is drawn above it) and has no tooltip (H-08)', async () => {
    const user = userEvent.setup();
    // "Is that right?": a 2-letter placeholder keeps its 2 dashes on hover.
    const frame = (length: number, after = ''): WordSlot => ({ kind: 'empty', before: '', after, length });
    render(
      <HintPanel level={1} result={result([frame(2), frame(4), frame(5, '?')])} stale={false} onReveal={vi.fn()} />,
    );
    const two = slot(0);
    expect(two.textContent).toBe('__');
    await user.hover(two);
    expect(two.textContent).toBe('__');
    expect(two).toHaveAttribute('data-reveal', 'true');
    expect(two).not.toHaveAttribute('title');
    expect(two).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByRole('button', { name: /^Hiện từ$/ })).toBeNull();
  });

  it('clicking a placeholder asks to reveal that word; a revealed word shows in blue (H-08)', async () => {
    const user = userEvent.setup();
    const { onReveal, rerender } = renderPanel(1, empty());
    await user.click(slot(2));
    expect(onReveal).toHaveBeenCalledWith(2);
    const slots = empty();
    slots[2] = at(2, { kind: 'revealed', word: 'the' });
    rerender(<HintPanel level={1} result={result(slots)} stale={false} onReveal={onReveal} />);
    expect(slot(2)).toHaveAttribute('data-slot', 'revealed');
    expect(slot(2)).toHaveTextContent('the');
    expect(slot(2).tagName).not.toBe('BUTTON');
  });

  it('placeholders are keyboard buttons whose names do not give the word away', () => {
    renderPanel(1, empty());
    const buttons = [...panel().querySelectorAll<HTMLElement>('[data-reveal]')];
    expect(buttons).toHaveLength(WORDS.length);
    expect(buttons.every((b) => b.tagName === 'BUTTON')).toBe(true);
    expect(buttons[0]).toHaveAccessibleName('Hiện từ số 1 (5 ký tự)');
    for (const b of buttons) expect(b.getAttribute('aria-label') ?? '').not.toMatch(/maria|person|ship/i);
  });

  it('fades and says "Enter để kiểm tra lại" after the text is edited (H-04)', () => {
    const { rerender } = renderPanel(1, empty());
    expect(panel()).toHaveAttribute('data-stale', 'false');
    expect(screen.queryByText(/Enter để kiểm tra lại/)).toBeNull();
    rerender(<HintPanel level={1} result={result(empty())} stale onReveal={vi.fn()} />);
    expect(panel()).toHaveAttribute('data-stale', 'true');
    expect(screen.getByText(/Enter để kiểm tra lại/)).toBeInTheDocument();
  });

  it.each([1, 2, 3, 4] as const)('shows no threshold, level name or progress at level %i (FR-044)', (level) => {
    const slots = empty();
    slots[0] = at(0, { kind: 'correct', word: 'Maria', ordered: true });
    const { container } = renderPanel(level, slots, { firstLetters: WORDS.map((t) => t.charAt(0)) });
    expect(container.textContent).not.toMatch(FORBIDDEN);
    expect(screen.queryByRole('progressbar')).toBeNull();
  });
});
