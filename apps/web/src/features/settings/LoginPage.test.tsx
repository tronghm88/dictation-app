import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { codedProblem, json, mockBackend, problem, renderApp } from '../../test/renderApp';

describe('LoginPage', () => {
  it('signs in and returns to the page the user wanted', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'POST /auth/login': [json(200, { accessToken: 'tok-login', expiresIn: 900 })],
    });
    const { router, api } = renderApp('/notebook', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Mật khẩu'), 'secret-pass');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByRole('heading', { name: 'Sổ từ vựng' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/notebook');
    expect(api.getAccessToken()).toBe('tok-login');

    const loginCall = fetch.mock.calls.find(([u]) => u === '/api/auth/login');
    expect(JSON.parse(String(loginCall?.[1].body))).toEqual({
      email: 'me@example.com',
      password: 'secret-pass',
    });
  });

  it('shows an error for wrong credentials', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'POST /auth/login': [problem(401, 'Invalid credentials')],
    });
    const { router } = renderApp('/login', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Mật khẩu'), 'wrong-pass');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Email hoặc mật khẩu không đúng.');
    expect(router.state.location.pathname).toBe('/login');
    expect(screen.getByRole('button', { name: 'Đăng nhập' })).toBeEnabled();
  });

  it('shows a rate-limit message on 429', async () => {
    const fetch = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'POST /auth/login': [problem(429, 'Too Many Requests')],
    });
    renderApp('/login', fetch);
    const user = userEvent.setup();

    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Mật khẩu'), 'some-pass');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('thử quá nhiều lần');
  });

  it('goes to videos when already signed in', async () => {
    const fetch = mockBackend({ 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] });
    const { router } = renderApp('/login', fetch);

    expect(await screen.findByRole('heading', { name: 'Luyện nghe' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/videos');
  });

  it.each([
    ['account_pending', 'Tài khoản của bạn đang chờ duyệt.'],
    ['account_disabled', 'Tài khoản này đã bị khóa. Hãy liên hệ quản trị viên.'],
  ])('shows its own message for 403 %s (spec 003)', async (code, message) => {
    const fetch = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'POST /auth/login': [codedProblem(403, code)],
    });
    renderApp('/login', fetch);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Email'), 'me@example.com');
    await user.type(screen.getByLabelText('Mật khẩu'), 'right-pass');
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('links to the sign-up page only when sign-up is open (spec 003 US8)', async () => {
    const open = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'GET /meta': [json(200, { signupEnabled: true, sharedWorkerEnabled: false })],
    });
    const { router, unmount } = renderApp('/login', open);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Tạo tài khoản' }));
    expect(router.state.location.pathname).toBe('/signup');
    unmount();

    const closed = mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'GET /meta': [json(200, { signupEnabled: false, sharedWorkerEnabled: false })],
    });
    renderApp('/login', closed);
    expect(await screen.findByRole('button', { name: 'Đăng nhập' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Tạo tài khoản' })).not.toBeInTheDocument();
  });
});
