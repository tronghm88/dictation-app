import { checkListedItems, type LibraryRowState } from '../../src/playlist-imports/item-checks';

/** Spec 006 T038: the left-out reasons after listing (research R5), in order, first match wins. */
describe('checkListedItems', () => {
  const item = (youtubeId: string, extra: Record<string, unknown> = {}) => ({
    youtubeId,
    title: `Video ${youtubeId}`,
    durationS: 300,
    liveStatus: null,
    availability: 'public',
    ...extra,
  });
  const id = (n: number) => `video${String(n).padStart(6, '0')}`;
  const MAX_S = 90 * 60;

  it('keeps list order, stores duplicates once, and gives every other item a state', () => {
    const library = new Map<string, LibraryRowState>([
      [id(2), { status: 'ready', errorCode: null }],
      [id(3), { status: 'failed', errorCode: 'too_long' }],
      [id(4), { status: 'failed', errorCode: 'download_failed' }],
    ]);
    const out = checkListedItems(
      [
        item(id(1)),
        item(id(1)), // duplicate: not stored
        item(id(2)),
        item(id(3)),
        item(id(4)),
        item(id(5), { liveStatus: 'is_live' }),
        item(id(6), { liveStatus: 'was_live' }),
        item(id(7), { availability: 'private' }),
        item(id(8), { availability: 'subscriber_only' }),
        item(id(9), { durationS: MAX_S + 1 }),
        item(id(10), { durationS: null, liveStatus: null, availability: null, title: null }),
        item(id(11), { liveStatus: 'post_live', availability: 'unlisted', durationS: MAX_S }),
      ],
      library,
      MAX_S,
    );
    expect(out.duplicates).toBe(1);
    expect(out.items.map((i) => [i.youtubeId, i.position, i.state, i.reasonCode])).toEqual([
      [id(1), 0, 'waiting', null],
      [id(2), 1, 'left_out', 'already_in_library'],
      [id(3), 2, 'left_out', 'already_in_library'],
      [id(4), 3, 'waiting', null], // failed earlier for a reason that may pass now: retried
      [id(5), 4, 'left_out', 'live'],
      [id(6), 5, 'left_out', 'live'],
      [id(7), 6, 'left_out', 'unavailable'],
      [id(8), 7, 'left_out', 'unavailable'],
      [id(9), 8, 'left_out', 'too_long'],
      [id(10), 9, 'waiting', null],
      [id(11), 10, 'waiting', null],
    ]);
  });

  it('already in the library wins over the other reasons', () => {
    const library = new Map<string, LibraryRowState>([[id(1), { status: 'queued', errorCode: null }]]);
    const out = checkListedItems([item(id(1), { liveStatus: 'is_live', durationS: MAX_S + 10 })], library, MAX_S);
    expect(out.items[0]).toMatchObject({ state: 'left_out', reasonCode: 'already_in_library' });
  });

  it('a library row that failed with a lasting code counts as already there', () => {
    for (const code of ['too_long', 'video_unavailable', 'not_embeddable']) {
      const library = new Map<string, LibraryRowState>([[id(1), { status: 'failed', errorCode: code }]]);
      expect(checkListedItems([item(id(1))], library, MAX_S).items[0]?.reasonCode).toBe('already_in_library');
    }
  });

  it('keeps title and duration for the item rows', () => {
    const out = checkListedItems([item(id(1), { title: 'Hello', durationS: 12.5 })], new Map(), MAX_S);
    expect(out.items[0]).toMatchObject({ title: 'Hello', durationS: 12.5 });
  });
});
