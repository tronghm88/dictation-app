import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TimeBar } from './TimeBar';
import type { RelativeRange } from './TimeBar';

function Harness({ duration = 4, initial = { from: 0, to: 4 }, onPlay = vi.fn() }) {
  const [range, setRange] = useState<RelativeRange>(initial);
  return <TimeBar duration={duration} range={range} minLength={0.5} onChange={setRange} onPlay={onPlay} />;
}

const start = () => screen.getByRole('slider', { name: 'Bắt đầu đoạn' });
const end = () => screen.getByRole('slider', { name: 'Kết thúc đoạn' });

describe('TimeBar (FR-023, T074)', () => {
  it('shows two labelled handles with values in seconds and no words', () => {
    render(<Harness />);
    expect(start()).toHaveAttribute('aria-valuenow', '0');
    expect(end()).toHaveAttribute('aria-valuenow', '4');
    expect(end()).toHaveAttribute('aria-valuetext', '4,0 giây');
    expect(screen.getByText('0,0 s – 4,0 s')).toBeInTheDocument();
    // No words and no word count (FR-023).
    expect(screen.queryByText(/từ/)).not.toBeInTheDocument();
  });

  it('moves handles with the keyboard (0.1 s, Shift = 0.5 s, Home/End)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    start().focus();
    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(start()).toHaveAttribute('aria-valuenow', '0.2');
    await user.keyboard('{Shift>}{ArrowRight}{/Shift}');
    expect(start()).toHaveAttribute('aria-valuenow', '0.7');
    end().focus();
    await user.keyboard('{Home}');
    // Keeps the minimum length after the start handle.
    expect(end()).toHaveAttribute('aria-valuenow', '1.2');
    await user.keyboard('{End}');
    expect(end()).toHaveAttribute('aria-valuenow', '4');
  });

  it('keeps the handles apart by the minimum length', async () => {
    const user = userEvent.setup();
    render(<Harness initial={{ from: 1, to: 1.6 }} />);
    start().focus();
    await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}');
    expect(start()).toHaveAttribute('aria-valuenow', '1.1');
  });

  it('drags a handle with the pointer', () => {
    render(<Harness />);
    const track = screen.getByTestId('timebar-track');
    vi.spyOn(track, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      width: 400,
      top: 0,
      height: 10,
      right: 500,
      bottom: 10,
      x: 100,
      y: 0,
      toJSON: () => ({}),
    });
    fireEvent.pointerDown(end(), { clientX: 500, pointerId: 1 });
    fireEvent.pointerMove(end(), { clientX: 300, pointerId: 1 });
    fireEvent.pointerUp(end(), { clientX: 300, pointerId: 1 });
    expect(end()).toHaveAttribute('aria-valuenow', '2');
  });

  it('plays the selected range and can reset to the whole sentence', async () => {
    const user = userEvent.setup();
    const onPlay = vi.fn();
    render(<Harness initial={{ from: 1, to: 2 }} onPlay={onPlay} />);
    await user.click(screen.getByRole('button', { name: 'Nghe đoạn đã chọn' }));
    expect(onPlay).toHaveBeenCalledOnce();
    await user.click(screen.getByRole('button', { name: 'Cả câu' }));
    expect(start()).toHaveAttribute('aria-valuenow', '0');
    expect(end()).toHaveAttribute('aria-valuenow', '4');
  });
});
