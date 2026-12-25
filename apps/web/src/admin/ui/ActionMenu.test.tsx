import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ActionMenu } from './ActionMenu';

/** Fast change 20261225-114838 (admin-ui): row actions collapsed into one menu. */
function renderMenu(onLock = vi.fn()) {
  render(
    <>
      <ActionMenu label="Thao tác cho bob@example.com">
        <button type="button" onClick={onLock}>
          Khóa
        </button>
        <button type="button">Đặt mật khẩu mới</button>
      </ActionMenu>
      <p>outside</p>
    </>,
  );
  return { trigger: screen.getByRole('button', { name: 'Thao tác cho bob@example.com' }), onLock };
}

describe('ActionMenu', () => {
  it('hides the actions until the menu is opened, then focuses the first one', async () => {
    const { trigger } = renderMenu();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Khóa' })).not.toBeInTheDocument();
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Khóa' })).toHaveFocus();
  });

  it('moves with the arrow keys and closes with Esc, giving focus back to the button', async () => {
    const { trigger } = renderMenu();
    await userEvent.click(trigger);
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Đặt mật khẩu mới' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Khóa' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(screen.getByRole('button', { name: 'Đặt mật khẩu mới' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Khóa' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('runs an action and closes; a click outside also closes', async () => {
    const { trigger, onLock } = renderMenu();
    await userEvent.click(trigger);
    await userEvent.click(screen.getByRole('button', { name: 'Khóa' }));
    expect(onLock).toHaveBeenCalledOnce();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(trigger);
    await userEvent.click(screen.getByText('outside'));
    expect(screen.queryByRole('button', { name: 'Khóa' })).not.toBeInTheDocument();
  });
});
