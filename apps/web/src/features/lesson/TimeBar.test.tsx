import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { TimeBar, rangeForSlot } from './TimeBar';
import type { RelativeRange } from './TimeBar';

function Harness({ duration = 4, initial = { from: 0, to: 4 } }) {
  const [range, setRange] = useState<RelativeRange>(initial);
  return <TimeBar duration={duration} range={range} minLength={0.5} onChange={setRange} />;
}

const start = () => screen.getByRole('slider', { name: 'Bắt đầu đoạn' });
const end = () => screen.getByRole('slider', { name: 'Kết thúc đoạn' });

describe('TimeBar (FR-023, T074)', () => {
  it('shows two labelled handles with values in seconds and no words', () => {
    render(<Harness />);
    expect(start()).toHaveAttribute('aria-valuenow', '0');
    expect(end()).toHaveAttribute('aria-valuenow', '4');
    expect(end()).toHaveAttribute('aria-valuetext', '4,0 giây');
    // No start–end text: times show only in a tooltip while a handle moves (#20261210-104042).
    expect(screen.queryByText(/ s – /)).not.toBeInTheDocument();
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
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

  it('has no buttons: play and reset live in the control row (#20261210-104042)', () => {
    render(<Harness initial={{ from: 1, to: 2 }} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('shows the time of the dragged handle in a tooltip that moves with it (#20261210-104042)', () => {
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
    fireEvent.pointerDown(start(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(start(), { clientX: 200, pointerId: 1 });
    const tip = screen.getByRole('tooltip');
    expect(tip).toHaveTextContent('1,0 s');
    expect(start()).toContainElement(tip);
    fireEvent.pointerUp(start(), { clientX: 200, pointerId: 1 });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    fireEvent.pointerDown(end(), { clientX: 500, pointerId: 2 });
    fireEvent.pointerMove(end(), { clientX: 400, pointerId: 2 });
    expect(end()).toContainElement(screen.getByRole('tooltip'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('3,0 s');
    fireEvent.pointerUp(end(), { clientX: 400, pointerId: 2 });
  });

  it('shows the tooltip while a handle moves with the keyboard, hides it on blur', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    start().focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tooltip')).toHaveTextContent('0,1 s');
    act(() => start().blur());
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });
});

describe('rangeForSlot (#20261223-104558)', () => {
  it('gives the N-th 2-second part, cut at the sentence end', () => {
    expect(rangeForSlot(1, 7, 0.5)).toEqual({ from: 0, to: 2 });
    expect(rangeForSlot(2, 7, 0.5)).toEqual({ from: 2, to: 4 });
    expect(rangeForSlot(4, 7, 0.5)).toEqual({ from: 6, to: 7 });
    expect(rangeForSlot(1, 1.5, 0.5)).toEqual({ from: 0, to: 1.5 });
  });

  it('moves the start back to keep the minimum length', () => {
    expect(rangeForSlot(4, 6.2, 0.5)).toEqual({ from: 5.7, to: 6.2 });
  });

  it('gives null for a part that starts at or after the end', () => {
    expect(rangeForSlot(5, 7, 0.5)).toBeNull();
    expect(rangeForSlot(4, 6, 0.5)).toBeNull();
    expect(rangeForSlot(9, 15, 0.5)).toBeNull();
  });
});
