import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Segment, SegmentStatus } from './lessonModel';
import { Outline } from './Outline';

const seg = (n: number, text: string, editedText: string | null = null): Segment => ({
  id: `s${n}`,
  idx: n - 1,
  start: n * 2,
  end: n * 2 + 1.5,
  text,
  editedText,
  translationVi: null,
  lowConfidenceWordIdx: [],
  properNouns: [],
});

const segments = [
  seg(1, 'I am 20.'),
  seg(2, 'She sells sea shells.', 'She sells shells.'),
  seg(3, 'Secret words here.'),
];

function renderOutline(
  statuses: Record<string, SegmentStatus>,
  currentIdx = 2,
  scores: Record<string, number | null> = {},
) {
  const props = { onSelect: vi.fn(), onRedo: vi.fn(), onRestart: vi.fn() };
  render(
    <Outline segments={segments} statuses={statuses} scores={scores} currentIdx={currentIdx} {...props} />,
  );
  return props;
}

describe('Outline (T079)', () => {
  it('lists every sentence with its status and the done count', () => {
    renderOutline({ s1: 'completed', s2: 'skipped', s3: 'in_progress' });
    const nav = screen.getByRole('navigation', { name: 'Các câu trong bài' });
    expect(within(nav).getByRole('heading')).toHaveTextContent('Các câu (2/3)');
    const items = within(nav).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Xong');
    expect(items[1]).toHaveTextContent('Bỏ qua');
    expect(items[2]).toHaveTextContent('Đang làm');
  });

  it('shows the text only of finished sentences (no words or word count before)', () => {
    renderOutline({ s1: 'completed', s2: 'skipped' });
    expect(screen.getByText('I am 20.')).toBeInTheDocument();
    // The corrected answer is shown for a corrected sentence.
    expect(screen.getByText('She sells shells.')).toBeInTheDocument();
    expect(screen.queryByText(/Secret/)).not.toBeInTheDocument();
    expect(screen.queryByText(/từ$/)).not.toBeInTheDocument();
  });

  it('shows the score of completed sentences only', () => {
    renderOutline({ s1: 'completed', s2: 'skipped', s3: 'in_progress' }, 2, { s1: 88, s2: 0, s3: 70 });
    const items = screen.getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('88 điểm');
    expect(items[1]).not.toHaveTextContent('điểm');
    expect(items[2]).not.toHaveTextContent('điểm');
  });

  it('marks the current sentence and selects another one', async () => {
    const user = userEvent.setup();
    const props = renderOutline({}, 2);
    expect(screen.getByRole('button', { name: /^Câu 3/ })).toHaveAttribute('aria-current', 'true');
    await user.click(screen.getByRole('button', { name: /^Câu 1/ }));
    expect(props.onSelect).toHaveBeenCalledWith(0);
  });

  it('offers redo for finished sentences only', async () => {
    const user = userEvent.setup();
    const props = renderOutline({ s1: 'completed' });
    expect(screen.getAllByRole('button', { name: /^Làm lại câu/ })).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Làm lại câu 1' }));
    expect(props.onRedo).toHaveBeenCalledWith(0);
  });

  it('offers to restart the lesson when every sentence is finished', async () => {
    const user = userEvent.setup();
    renderOutline({ s1: 'completed', s2: 'skipped' });
    expect(screen.queryByRole('button', { name: 'Bắt đầu lại bài học' })).not.toBeInTheDocument();

    const props = { onSelect: vi.fn(), onRedo: vi.fn(), onRestart: vi.fn() };
    render(
      <Outline
        segments={segments}
        statuses={{ s1: 'completed', s2: 'skipped', s3: 'revealed' }}
        scores={{}}
        currentIdx={0}
        {...props}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Bắt đầu lại bài học' }));
    expect(props.onRestart).toHaveBeenCalledOnce();
  });
});
