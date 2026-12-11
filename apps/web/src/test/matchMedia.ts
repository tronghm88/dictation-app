// jsdom has no `window.matchMedia`. This fake answers `min-width` and `any-pointer: fine`
// queries (joined with "and") from a fake viewport that tests can change.

export interface FakeViewport {
  width: number;
  finePointer: boolean;
}

interface FakeMql {
  query: string;
  matches: boolean;
  listeners: Set<(e: { matches: boolean }) => void>;
}

function evaluate(query: string, vp: FakeViewport): boolean {
  return query.split(/\s+and\s+/).every((part) => {
    const minWidth = /\(min-width:\s*(\d+)px\)/.exec(part);
    if (minWidth) return vp.width >= Number(minWidth[1]);
    const maxWidth = /\(max-width:\s*(\d+)px\)/.exec(part);
    if (maxWidth) return vp.width <= Number(maxWidth[1]);
    if (/\((any-)?pointer:\s*fine\)/.test(part)) return vp.finePointer;
    if (/\((any-)?pointer:\s*coarse\)/.test(part)) return !vp.finePointer;
    return false;
  });
}

const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');

/** Installs a fake `matchMedia`; `set()` changes the viewport and notifies listeners. */
export function installMatchMedia(initial: FakeViewport = { width: 1280, finePointer: true }) {
  let viewport = initial;
  const lists: FakeMql[] = [];

  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => {
      const mql: FakeMql = { query, matches: evaluate(query, viewport), listeners: new Set() };
      lists.push(mql);
      return {
        media: query,
        get matches() {
          return mql.matches;
        },
        addEventListener: (_type: 'change', l: (e: { matches: boolean }) => void) => mql.listeners.add(l),
        removeEventListener: (_type: 'change', l: (e: { matches: boolean }) => void) =>
          mql.listeners.delete(l),
        addListener: (l: (e: { matches: boolean }) => void) => mql.listeners.add(l),
        removeListener: (l: (e: { matches: boolean }) => void) => mql.listeners.delete(l),
        onchange: null,
        dispatchEvent: () => true,
      };
    },
  });

  return {
    set(next: FakeViewport) {
      viewport = next;
      for (const mql of lists) {
        const matches = evaluate(mql.query, viewport);
        if (matches !== mql.matches) {
          mql.matches = matches;
          for (const l of mql.listeners) l({ matches });
        }
      }
    },
  };
}

/** Removes the fake (restores jsdom's missing `matchMedia`). */
installMatchMedia.restore = () => {
  if (original) Object.defineProperty(window, 'matchMedia', original);
  else delete (window as { matchMedia?: unknown }).matchMedia;
};
