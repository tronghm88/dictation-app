import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { codedProblem, json, mockBackend, problem, renderApp } from '../../test/renderApp';
import { DATA_NOTE } from './SignupPage';

const OPEN = { 'GET /meta': [json(200, { signupEnabled: true, sharedWorkerEnabled: false })] };
const ANON = { 'POST /auth/refresh': [problem(401, 'Unauthorized')] };

interface FillOptions {
  name?: string;
  email?: string;
  password?: string;
  again?: string;
  accept?: boolean;
}

async function fill(user: ReturnType<typeof userEvent.setup>, options: FillOptions = {}) {
  const { name = 'Windy', email = 'new@example.com', password = 'a fine password', accept = true } = options;
  const again = options.again ?? password;
  if (name) await user.type(await screen.findByLabelText('Tên'), name);
  await user.type(await screen.findByLabelText('Email'), email);
  await user.type(screen.getByLabelText('Mật khẩu'), password);
  await user.type(screen.getByLabelText('Nhập lại mật khẩu'), again);
  if (accept) await user.click(screen.getByRole('checkbox', { name: 'Tôi đã hiểu và đồng ý.' }));
  await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
}

describe('SignupPage (spec 003 US1)', () => {
  it('sends the request and shows the waiting-for-approval message; the person stays signed out', async () => {
    const fetch = mockBackend({ ...ANON, ...OPEN, 'POST /auth/signup': [json(202, { status: 'pending' })] });
    const { api } = renderApp('/signup', fetch);
    const user = userEvent.setup();

    expect(await screen.findByText(/được xử lý trên một máy do chủ ứng dụng vận hành/)).toBeInTheDocument();
    // Spec 002 FR-028 (data note version 2026-12-2): uploaded audio files.
    expect(
      screen.getByText(/File audio bạn tải lên được lưu ở một nhà cung cấp lưu trữ bên thứ ba/),
    ).toHaveTextContent('chúng không được gửi tới dịch vụ AI nào.');
    await fill(user, { email: '  New@Example.com ' });

    expect(await screen.findByRole('status')).toHaveTextContent('Tài khoản đang chờ quản trị viên duyệt');
    const call = fetch.mock.calls.find(([u]) => u === '/api/auth/signup');
    expect(JSON.parse(String(call?.[1].body))).toEqual({
      name: 'Windy',
      email: 'New@Example.com',
      password: 'a fine password',
      acceptDataNote: true,
    });
    expect(api.getAccessToken()).toBeNull();
  });

  it('shows that sign-up is closed when the switch is off', async () => {
    const fetch = mockBackend({
      ...ANON,
      'GET /meta': [json(200, { signupEnabled: false, sharedWorkerEnabled: false })],
    });
    renderApp('/signup', fetch);
    expect(await screen.findByText('Hiện chưa mở đăng ký.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạo tài khoản' })).not.toBeInTheDocument();
  });
});

describe('SignupPage data note (spec 013 FR-017)', () => {
  it('says that the app counts each use of AI and that administrators see the numbers', () => {
    expect(DATA_NOTE).toContain(
      'Ứng dụng đếm số lần mỗi người dùng AI; quản trị viên xem được các con số này, không xem được nội dung qua đó.',
    );
  });
});

describe('SignupPage name (fast 20261219-113633)', () => {
  const RULE = 'Tên chỉ gồm chữ cái không dấu, số và dấu cách, dài 1–30 ký tự.';

  it('asks for a name first, and sends it trimmed', async () => {
    const fetch = mockBackend({ ...ANON, ...OPEN, 'POST /auth/signup': [json(202, { status: 'pending' })] });
    renderApp('/signup', fetch);
    await screen.findByLabelText('Email');
    expect(screen.queryByLabelText('Tên')).toBeInTheDocument();
    await fill(userEvent.setup(), { name: '  Windy H ' });
    await screen.findByRole('status');
    const call = fetch.mock.calls.find(([u]) => u === '/api/auth/signup');
    expect(JSON.parse(String(call?.[1].body)).name).toBe('Windy H');
  });

  it.each(['', 'Hoàng', 'Windy_H', 'Windy  H', 'a'.repeat(31)])(
    'refuses the name %j without calling the api',
    async (name) => {
      const fetch = mockBackend({ ...ANON, ...OPEN });
      renderApp('/signup', fetch);
      await screen.findByLabelText('Email');
      expect(screen.queryByLabelText('Tên')).toBeInTheDocument();
      await fill(userEvent.setup(), { name });
      expect(await screen.findByText(RULE)).toBeInTheDocument();
      expect(fetch.mock.calls.some(([u]) => u === '/api/auth/signup')).toBe(false);
    },
  );

  it('maps a server error on /name to the rule message', async () => {
    const fetch = mockBackend({
      ...ANON,
      ...OPEN,
      'POST /auth/signup': [
        codedProblem(422, 'validation_error', { errors: [{ path: '/name', message: 'x', keyword: 'pattern' }] }),
      ],
    });
    renderApp('/signup', fetch);
    await screen.findByLabelText('Email');
    expect(screen.queryByLabelText('Tên')).toBeInTheDocument();
    await fill(userEvent.setup());
    expect(await screen.findByText(RULE)).toBeInTheDocument();
  });
});

describe('SignupPage input errors (spec 003 US2)', () => {
  it('says the passwords do not match without calling the api', async () => {
    const fetch = mockBackend({ ...ANON, ...OPEN });
    renderApp('/signup', fetch);
    const user = userEvent.setup();
    await fill(user, { again: 'another password' });
    expect(await screen.findByText('Hai mật khẩu không khớp.')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => u === '/api/auth/signup')).toBe(false);
  });

  it('asks to accept the note when the box is not ticked', async () => {
    const fetch = mockBackend({ ...ANON, ...OPEN });
    renderApp('/signup', fetch);
    const user = userEvent.setup();
    await fill(user, { accept: false });
    expect(await screen.findByText('Hãy đọc và đồng ý với ghi chú để tiếp tục.')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => u === '/api/auth/signup')).toBe(false);
  });

  it('says the password is too short without calling the api', async () => {
    const fetch = mockBackend({ ...ANON, ...OPEN });
    renderApp('/signup', fetch);
    const user = userEvent.setup();
    await fill(user, { password: 'short' });
    expect(await screen.findByText('Mật khẩu cần ít nhất 8 ký tự.')).toBeInTheDocument();
    expect(fetch.mock.calls.some(([u]) => u === '/api/auth/signup')).toBe(false);
  });

  it('maps a server field error, keeps the email and clears both passwords', async () => {
    const fetch = mockBackend({
      ...ANON,
      ...OPEN,
      'POST /auth/signup': [
        codedProblem(422, 'validation_error', {
          errors: [{ path: '/email', message: 'x', keyword: 'format' }],
        }),
      ],
    });
    renderApp('/signup', fetch);
    const user = userEvent.setup();
    await fill(user, { email: 'odd@example' });
    expect(await screen.findByText('Hãy nhập một địa chỉ email hợp lệ.')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveValue('odd@example');
    expect(screen.getByLabelText('Mật khẩu')).toHaveValue('');
    expect(screen.getByLabelText('Nhập lại mật khẩu')).toHaveValue('');
  });

  it('shows how many minutes to wait after too many attempts', async () => {
    const fetch = mockBackend({
      ...ANON,
      ...OPEN,
      'POST /auth/signup': [codedProblem(429, 'too_many_signup_attempts', { retryAfterS: 600 })],
    });
    renderApp('/signup', fetch);
    const user = userEvent.setup();
    await fill(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy thử lại sau 10 phút.');
  });
});

describe('SignupPage links (spec 003 US8)', () => {
  it('links back to the sign-in page', async () => {
    const fetch = mockBackend({ ...ANON, ...OPEN });
    const { router } = renderApp('/signup', fetch);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('link', { name: 'Đã có tài khoản? Đăng nhập' }));
    expect(router.state.location.pathname).toBe('/login');
  });

  it('sends a signed-in learner to the home page', async () => {
    const fetch = mockBackend({ ...OPEN, 'POST /auth/refresh': [json(200, { accessToken: 'tok' })] });
    const { router } = renderApp('/signup', fetch);
    expect(await screen.findByRole('heading', { name: 'Trang chủ' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });
});
