import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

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

    expect(await screen.findByRole('heading', { name: 'Video' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/videos');
  });
});
