import { act, render, renderHook, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { DesktopOnly, DICTATION_MEDIA_QUERY, useIsDictationCapable } from './DesktopOnly';
import { installMatchMedia } from '../../test/matchMedia';

afterEach(() => installMatchMedia.restore());

describe('useIsDictationCapable (FR-082, research R7)', () => {
  it('is true on a wide screen with a fine pointer', () => {
    installMatchMedia({ width: 1280, finePointer: true });
    const { result } = renderHook(() => useIsDictationCapable());
    expect(result.current).toBe(true);
  });

  it('is false on a phone (narrow, touch only)', () => {
    installMatchMedia({ width: 390, finePointer: false });
    const { result } = renderHook(() => useIsDictationCapable());
    expect(result.current).toBe(false);
  });

  it('is false on a wide touch-only tablet', () => {
    installMatchMedia({ width: 1024, finePointer: false });
    const { result } = renderHook(() => useIsDictationCapable());
    expect(result.current).toBe(false);
  });

  it('follows changes of the viewport', () => {
    const media = installMatchMedia({ width: 1280, finePointer: true });
    const { result } = renderHook(() => useIsDictationCapable());
    expect(result.current).toBe(true);
    act(() => media.set({ width: 500, finePointer: true }));
    expect(result.current).toBe(false);
  });

  it('uses one media query for width and pointer type', () => {
    expect(DICTATION_MEDIA_QUERY).toBe('(min-width: 768px) and (any-pointer: fine)');
  });
});

describe('DesktopOnly screen', () => {
  it('asks the learner to use a computer and links back to the video list', () => {
    const router = createMemoryRouter([{ path: '/', element: <DesktopOnly /> }]);
    render(<RouterProvider router={router} />);
    expect(screen.getByRole('heading', { name: 'Hãy dùng máy tính để luyện nghe chép' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Về danh sách video' })).toHaveAttribute('href', '/videos');
  });
});
