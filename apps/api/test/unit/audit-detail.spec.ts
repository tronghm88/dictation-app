import { auditDetail } from '../../src/audit/audit.service';

describe('audit detail builders (spec 004 T017, data-model §6)', () => {
  it('quota_set keeps the old and the new value', () => {
    expect(auditDetail.quotaSet({ mode: 'default' }, { mode: 'custom', value: 3 })).toEqual({
      before: { mode: 'default' },
      after: { mode: 'custom', value: 3 },
    });
  });

  it('library_meta_set holds only the changed fields', () => {
    expect(auditDetail.libraryMetaSet('v1', { cefrLevel: 'B1' })).toEqual({ videoId: 'v1', cefrLevel: 'B1' });
    expect(auditDetail.libraryMetaSet('v1', { categoryId: null, tags: ['news'] })).toEqual({
      videoId: 'v1',
      categoryId: null,
      tags: ['news'],
    });
  });

  it('copies id lists so later changes of the caller’s array do not change the row', () => {
    const list = ['a', 'b'];
    const detail = auditDetail.libraryMove('u1', list);
    list.push('c');
    expect(detail).toEqual({ fromUserId: 'u1', videoIds: ['a', 'b'] });
  });

  it('builders take ids and values only (no title or sentence parameter)', () => {
    expect(auditDetail.libraryAddLink('v1', 'dQw4w9WgXcQ')).toEqual({ videoId: 'v1', youtubeId: 'dQw4w9WgXcQ' });
    expect(auditDetail.suggestionApprove('s1', 'v1', 'lib1')).toEqual({
      suggestionId: 's1',
      videoId: 'v1',
      libraryVideoId: 'lib1',
      autoRejectedIds: [],
    });
    expect(auditDetail.levelEstimateRequest('v1', 'j1')).toEqual({ videoId: 'v1', jobId: 'j1' });
    expect(auditDetail.libraryAccess(true)).toEqual({ enabled: true });
  });
});
