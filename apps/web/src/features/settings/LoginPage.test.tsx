import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GOOGLE_CLIENT_ID, stubGoogle } from '../../test/googleStub';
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

/** Fast change 20261225-074000, capability google-sign-in. */
describe('LoginPage with Google', () => {
  afterEach(() => vi.unstubAllGlobals());

  const META = { signupEnabled: true, sharedWorkerEnabled: false, googleClientId: GOOGLE_CLIENT_ID };
  const anonymous = (routes: Parameters<typeof mockBackend>[0] = {}) =>
    mockBackend({
      'POST /auth/refresh': [problem(401, 'Unauthorized')],
      'GET /meta': [json(200, META)],
      ...routes,
    });
  const googleButton = () => screen.findByRole('button', { name: 'Đăng nhập bằng Google' });
  const bodies = (fetch: ReturnType<typeof mockBackend>) =>
    fetch.mock.calls.filter(([u]) => u === '/api/auth/google').map(([, init]) => JSON.parse(String(init.body)));

  it('signs in with Google, next to the email and password form', async () => {
    const google = stubGoogle();
    const fetch = anonymous({ 'POST /auth/google': [json(200, { accessToken: 'tok-g', expiresIn: 900 })] });
    const { router, api } = renderApp('/notebook', fetch);

    await userEvent.click(await googleButton());

    expect(await screen.findByRole('heading', { name: 'Sổ từ vựng' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/notebook');
    expect(api.getAccessToken()).toBe('tok-g');
    expect(google.initialize).toHaveBeenCalledWith(expect.objectContaining({ client_id: GOOGLE_CLIENT_ID }));
    expect(bodies(fetch)).toEqual([{ credential: 'google-credential' }]);
  });

  it('shows no Google button without a client id', async () => {
    stubGoogle();
    renderApp('/login', anonymous({ 'GET /meta': [json(200, { ...META, googleClientId: null })] }));
    expect(await screen.findByRole('link', { name: 'Tạo tài khoản' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đăng nhập bằng Google' })).not.toBeInTheDocument();
  });

  it('asks a new Google user to accept the data note first', async () => {
    stubGoogle();
    const fetch = anonymous({
      'POST /auth/google': [
        codedProblem(409, 'data_note_required'),
        json(200, { accessToken: 'tok-new', expiresIn: 900 }),
      ],
    });
    const { router } = renderApp('/login', fetch);
    const user = userEvent.setup();
    await user.click(await googleButton());

    const agree = await screen.findByRole('checkbox', { name: 'Tôi đã hiểu và đồng ý.' });
    expect(screen.getByText(/xử lý trên một máy do chủ ứng dụng vận hành/)).toBeInTheDocument();
    const next = screen.getByRole('button', { name: 'Tiếp tục' });
    expect(next).toBeDisabled();
    await user.click(agree);
    await user.click(next);

    expect(await screen.findByRole('heading', { name: 'Luyện nghe' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/videos');
    expect(bodies(fetch)[1]).toEqual({ credential: 'google-credential', acceptDataNote: true });
  });

  it.each([
    [403, 'signup_closed', 'Hiện chưa mở đăng ký.'],
    [403, 'google_link_not_allowed', 'Hãy đăng nhập bằng email và mật khẩu.'],
    [403, 'account_disabled', 'Tài khoản này đã bị khóa.'],
    [401, 'invalid_google_token', 'Không đăng nhập được bằng Google.'],
  ])('shows a message for %i %s', async (status, code, message) => {
    stubGoogle();
    renderApp('/login', anonymous({ 'POST /auth/google': [codedProblem(status, code)] }));
    await userEvent.click(await googleButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });
});
