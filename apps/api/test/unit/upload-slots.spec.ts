import { UploadSlots } from '../../src/videos/upload-slots';

describe('UploadSlots (security review M1)', () => {
  it('allows one upload per learner and at most maxConcurrent in total', () => {
    const slots = new UploadSlots(2);
    expect(slots.acquire('a')).toBe('ok');
    expect(slots.acquire('a')).toBe('learner_busy');
    expect(slots.acquire('b')).toBe('ok');
    expect(slots.acquire('c')).toBe('full');
    // a learner who already uploads is told so, also when all slots are taken
    expect(slots.acquire('b')).toBe('learner_busy');
    expect(slots.inProgress).toBe(2);
  });

  it('gives a slot back on release', () => {
    const slots = new UploadSlots(1);
    expect(slots.acquire('a')).toBe('ok');
    slots.release('a');
    expect(slots.inProgress).toBe(0);
    expect(slots.acquire('b')).toBe('ok');
    expect(slots.acquire('a')).toBe('full');
  });
});
