import { vi } from 'vitest';

export const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';

/**
 * Stands in for Google Identity Services: the rendered button gives `credential` to the page's
 * callback, as a finished Google popup would.
 */
export function stubGoogle(credential = 'google-credential') {
  let callback: (response: { credential: string }) => void = () => {};
  const initialize = vi.fn((config: { client_id: string; callback: typeof callback }) => {
    callback = config.callback;
  });
  const renderButton = vi.fn((parent: HTMLElement) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Đăng nhập bằng Google';
    button.addEventListener('click', () => callback({ credential }));
    parent.replaceChildren(button);
  });
  vi.stubGlobal('google', { accounts: { id: { initialize, renderButton } } });
  return { initialize, renderButton };
}
