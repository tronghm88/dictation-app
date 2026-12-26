// Spec 008 research R4: while a shadowing recording runs, the other pages of this browser must not
// count the same minutes as active time (FR-013).

const KEY = 'dictation.shadowingRecordingAt';
/** A recording beats with each part (5 s); without a beat for this long it is over. */
const FRESH_MS = 10_000;

/** Storage can be blocked by the browser: then tabs cannot tell each other, nothing else changes. */
const quietly = (write: () => void) => {
  try {
    write();
  } catch {
    /* blocked */
  }
};

export const beat = () => quietly(() => localStorage.setItem(KEY, String(Date.now())));
export const stopBeating = () => quietly(() => localStorage.removeItem(KEY));

export function recordingElsewhere(): boolean {
  try {
    const at = Number(localStorage.getItem(KEY));
    return at > 0 && Date.now() - at < FRESH_MS;
  } catch {
    return false;
  }
}
