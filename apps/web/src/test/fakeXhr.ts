// A small XMLHttpRequest stand-in for the audio upload (spec 002 T070). It sends the request
// to the same mocked fetch as the other calls (`mockBackend`), so the routes stay in one place,
// and it reports upload progress first. `hold` keeps the answer back until the test releases it.
import { vi } from 'vitest';

type FetchMock = (input: string, init: RequestInit) => Promise<Response>;

export interface FakeXhrControl {
  /** Requests sent so far: url, headers and the form data. */
  sent: { url: string; headers: Record<string, string>; body: FormData }[];
  /** Lets the held answers go (when installed with `hold: true`). */
  release(): void;
}

export function installFakeXhr(fetch: FetchMock, options: { hold?: boolean } = {}): FakeXhrControl {
  let releaseAll: () => void = () => undefined;
  let gate: Promise<void> = options.hold
    ? new Promise((r) => {
        releaseAll = r;
      })
    : Promise.resolve();
  const control: FakeXhrControl = {
    sent: [],
    release() {
      releaseAll();
      gate = Promise.resolve();
    },
  };

  class FakeXMLHttpRequest {
    status = 0;
    statusText = '';
    responseText = '';
    withCredentials = false;
    upload: { onprogress: ((e: ProgressEvent) => void) | null } = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    private method = 'GET';
    private url = '';
    private headers: Record<string, string> = {};
    private responseHeaders = new Headers();
    private aborted = false;

    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }

    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }

    getResponseHeader(name: string): string | null {
      return this.responseHeaders.get(name);
    }

    abort() {
      if (this.aborted) return;
      this.aborted = true;
      this.onabort?.();
    }

    send(body: FormData) {
      control.sent.push({ url: this.url, headers: { ...this.headers }, body });
      const file = body.get('file');
      const total = file instanceof Blob ? Math.max(file.size, 1) : 1;
      void (async () => {
        await Promise.resolve();
        if (this.aborted) return;
        this.upload.onprogress?.({ lengthComputable: true, loaded: total / 2, total } as ProgressEvent);
        await gate;
        if (this.aborted) return;
        this.upload.onprogress?.({ lengthComputable: true, loaded: total, total } as ProgressEvent);
        const res = await fetch(this.url, { method: this.method, headers: this.headers, body });
        if (this.aborted) return;
        this.status = res.status;
        this.statusText = res.statusText;
        this.responseHeaders = res.headers;
        this.responseText = await res.text();
        this.onload?.();
      })();
    }
  }

  vi.stubGlobal('XMLHttpRequest', FakeXMLHttpRequest);
  return control;
}
