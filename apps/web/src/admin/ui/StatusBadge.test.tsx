import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from './StatusBadge';

/** Fast change 20261220-192028 (admin-ui): status with icon and text, never colour alone. */
describe('StatusBadge', () => {
  it.each([
    ['success', 'Đang hoạt động'],
    ['warning', 'Chờ duyệt'],
    ['error', 'Đã vô hiệu hóa'],
    ['info', 'Mới'],
  ] as const)('shows a %s status with its text and a hidden icon', (tone, text) => {
    render(<StatusBadge tone={tone}>{text}</StatusBadge>);
    const badge = screen.getByText(text);
    expect(badge).toHaveAttribute('data-tone', tone);
    const icon = badge.querySelector('svg');
    expect(icon).not.toBeNull();
    expect(icon).toHaveAttribute('aria-hidden', 'true');
  });
});
