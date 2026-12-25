import { useEffect, useRef, useState } from 'react';
import styles from './settings.module.css';

const SCRIPT_SRC = 'https://accounts.google.com/gsi/client?hl=vi';

/** The part of Google Identity Services the app uses. */
interface GoogleId {
  initialize(config: { client_id: string; callback: (response: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } };
  }
}

let loading: Promise<GoogleId> | null = null;

/** Loads Google's script once, on the sign-in page only. */
function loadGoogle(): Promise<GoogleId> {
  if (window.google) return Promise.resolve(window.google.accounts.id);
  loading ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script');
    const failed = () => {
      // a later visit of the page tries again
      loading = null;
      script.remove();
      reject(new Error('Google sign-in did not load'));
    };
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => (window.google ? resolve(window.google.accounts.id) : failed());
    script.onerror = failed;
    document.head.appendChild(script);
  });
  return loading;
}

/** Google's own button. `onCredential` gets the ID token; the api verifies it. */
export function GoogleSignInButton({
  clientId,
  onCredential,
}: {
  clientId: string;
  onCredential(credential: string): void;
}) {
  const target = useRef<HTMLDivElement>(null);
  const handler = useRef(onCredential);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    handler.current = onCredential;
  });

  useEffect(() => {
    let active = true;
    loadGoogle().then(
      (google) => {
        if (!active || !target.current) return;
        google.initialize({ client_id: clientId, callback: (r) => handler.current(r.credential) });
        google.renderButton(target.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'signin_with',
          locale: 'vi',
          width: 320,
        });
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [clientId]);

  if (failed) return <p className={styles.googleFailed}>Không tải được đăng nhập Google.</p>;
  return <div ref={target} className={styles.google} />;
}
