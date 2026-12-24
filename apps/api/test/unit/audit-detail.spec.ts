import { AuditService, auditDetail } from '../../src/audit/audit.service';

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
    expect(auditDetail.libraryAddLink('v1', 'dQw4w9WgXcQ')).toEqual({
      videoId: 'v1',
      youtubeId: 'dQw4w9WgXcQ',
    });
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

describe('audit detail builders (spec 005 T025, data-model §7, research R11)', () => {
  const summary = {
    unchanged: 8,
    changed: 1,
    added: 2,
    retired: 2,
    splits: 1,
    merges: 0,
    deletes: 1,
    wordEdits: 3,
  };

  it('moderator_on / moderator_off have an empty detail (the target is in its own columns)', () => {
    expect(auditDetail.moderatorOn()).toEqual({});
    expect(auditDetail.moderatorOff()).toEqual({});
  });

  it('lesson_info_set holds [old, new] of the changed fields only, the title included', () => {
    expect(
      auditDetail.lessonInfoSet('v1', {
        title: ['Old title', 'New title'],
        cefrLevel: [null, 'B1'],
        tags: [['news'], ['news', 'travel']],
      }),
    ).toEqual({
      videoId: 'v1',
      changes: {
        title: ['Old title', 'New title'],
        cefrLevel: [null, 'B1'],
        tags: [['news'], ['news', 'travel']],
      },
    });
    expect(auditDetail.lessonInfoSet('v1', { categoryId: ['c1', null] })).toEqual({
      videoId: 'v1',
      changes: { categoryId: ['c1', null] },
    });
    expect(auditDetail.lessonInfoSet('v1', {})).toEqual({ videoId: 'v1', changes: {} });
  });

  it('lesson_info_set copies the tag lists', () => {
    const after = ['news'];
    const detail = auditDetail.lessonInfoSet('v1', { tags: [[], after] });
    after.push('later');
    expect(detail).toEqual({ videoId: 'v1', changes: { tags: [[], ['news']] } });
  });

  it('playlist_import_* hold the import id, the source and the category (spec 006 T013)', () => {
    const source = { importId: 'i1', sourceKind: 'channel' as const, sourceId: '@example', categoryId: 'c1' };
    expect(auditDetail.playlistImport(source)).toEqual(source);
    // only the known fields are kept
    const withTitle = { ...source, title: 'Some list title' } as unknown as typeof source;
    expect(auditDetail.playlistImport(withTitle)).toEqual(source);
  });

  it('timeline_save holds ids, versions and the summary counts only', () => {
    expect(auditDetail.timelineSave('v1', 3, 4, summary)).toEqual({
      videoId: 'v1',
      fromVersion: 3,
      toVersion: 4,
      summary,
    });
  });

  it('timeline summary keeps only the known count fields (no sentence text can slip in)', () => {
    const withText = { ...summary, text: 'a sentence', sentences: [{ w: 'x' }] } as unknown as typeof summary;
    expect(auditDetail.timelineSave('v1', 0, 1, withText)).toEqual({
      videoId: 'v1',
      fromVersion: 0,
      toVersion: 1,
      summary,
    });
  });

  it('timeline_restore adds the restored version', () => {
    expect(auditDetail.timelineRestore('v1', 4, 5, summary, 2)).toEqual({
      videoId: 'v1',
      fromVersion: 4,
      toVersion: 5,
      summary,
      restoredFrom: 2,
    });
  });

  it('report_status_set holds the report, the lesson and the two statuses', () => {
    expect(auditDetail.reportStatusSet('r1', 'v1', 'open', 'resolved')).toEqual({
      reportId: 'r1',
      videoId: 'v1',
      from: 'open',
      to: 'resolved',
    });
  });
});

describe('AuditService.record (spec 005 actor_user_id)', () => {
  type Row = Record<string, unknown>;
  const capture = () => {
    const rows: Row[] = [];
    const db = { auditEvent: { create: async ({ data }: { data: Row }) => void rows.push(data) } };
    return { rows, db: db as unknown as Parameters<AuditService['record']>[1] };
  };
  const service = new AuditService({} as unknown as ConstructorParameters<typeof AuditService>[0]);

  it('stores the moderator who acted in actor_user_id, with no admin id', async () => {
    const { rows, db } = capture();
    await service.record(
      {
        kind: 'timeline_save',
        outcome: 'success',
        actorUserId: 'u1',
        detail: auditDetail.timelineSave('v1', 0, 1, {
          unchanged: 1,
          changed: 0,
          added: 0,
          retired: 0,
          splits: 0,
          merges: 0,
          deletes: 0,
          wordEdits: 0,
        }),
      },
      db,
    );
    expect(rows[0]).toMatchObject({ kind: 'timeline_save', actorUserId: 'u1', adminId: null });
  });

  it('leaves actor_user_id empty for admin and system actions', async () => {
    const { rows, db } = capture();
    await service.record(
      {
        kind: 'moderator_on',
        outcome: 'success',
        adminId: 'a1',
        targetUserId: 'u2',
        targetEmail: 'learner@example.com',
        detail: auditDetail.moderatorOn(),
      },
      db,
    );
    expect(rows[0]).toMatchObject({
      kind: 'moderator_on',
      adminId: 'a1',
      actorUserId: null,
      targetUserId: 'u2',
    });
    expect(rows[0]!.targetEmailMasked).not.toBe('learner@example.com');
  });
});

describe('spec 007 audit details (T068): ids and changed field names only, never question text', () => {
  it('quiz_question_edit names the changed fields', () => {
    const fields = ['text', 'answerIdx'];
    const detail = auditDetail.quizQuestionEdit('v1', 'q1', 'q2', fields);
    fields.push('options');
    expect(detail).toEqual({ videoId: 'v1', questionId: 'q1', newQuestionId: 'q2', fields: ['text', 'answerIdx'] });
  });

  it('quiz_question_remove and quiz_recreate_request hold ids only', () => {
    expect(auditDetail.quizQuestionRemove('v1', 'q1')).toEqual({ videoId: 'v1', questionId: 'q1' });
    expect(auditDetail.quizRecreateRequest('v1', 'j1')).toEqual({ videoId: 'v1', jobId: 'j1' });
  });

  it('quiz_report_status_set holds the report, the question and the two states', () => {
    expect(auditDetail.quizReportStatusSet('r1', 'v1', 'q1', 'open', 'accepted', ['r2'])).toEqual({
      reportId: 'r1',
      videoId: 'v1',
      questionId: 'q1',
      from: 'open',
      to: 'accepted',
      closedReportIds: ['r2'],
    });
  });
});
