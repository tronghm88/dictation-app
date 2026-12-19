// Spec 005 US4 end to end (T078): the moderator's "Báo lỗi bài học" nav item with the open count,
// the reports grouped by sentence with the reporter label only (FR-034), "Mở trong trình sửa"
// selecting the right sentence (active → by id, retired → by time, FR-035), and "Đánh dấu đã xử
// lý" with a note (FR-036). The backend is an in-memory fake (editorSupport.ts).
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { VIDEO_ID } from './support';
import { EditorBackend, SID, openUser, sentence, sentenceList, spreadWords } from './editorSupport';
import type { StoredReport } from './editorSupport';

const R = (n: number) => `33333333-3333-4333-8333-00000000000${n}`;
const RETIRED_SEG = SID(90);

function backendWithReports() {
  const backend = new EditorBackend([
    sentence(1, 1, 4, spreadWords('Good morning everyone.', 1, 4)),
    sentence(2, 5, 8, spreadWords('I am twenty years old.', 5, 8), 2),
    sentence(3, 9, 14, spreadWords('It is raining so we stay home.', 9, 14)),
    sentence(4, 15, 18, spreadWords('See you soon.', 15, 18)),
  ]);
  const active = {
    segmentId: SID(2),
    videoId: VIDEO_ID,
    videoTitle: 'Small talk',
    idx: 1,
    retired: false,
    snapshotText: 'I am twenty years old.',
    snapshotStart: 5,
  };
  // Reported before a moderator split it: now covered by sentence 3 (9–14 s).
  const retired = {
    segmentId: RETIRED_SEG,
    videoId: VIDEO_ID,
    videoTitle: 'Small talk',
    idx: 2,
    retired: true,
    snapshotText: 'It is raining so',
    snapshotStart: 10.5,
  };
  const report = (id: string, group: StoredReport['group'], over: Partial<StoredReport>): StoredReport => ({
    id,
    kind: 'wrong_answer',
    note: null,
    createdAt: '2026-12-18T10:00:00.000Z',
    status: 'open',
    reporterLabel: 'Minh',
    statusNote: null,
    statusChangedAt: null,
    group,
    ...over,
  });
  backend.reports = [
    report(R(1), active, { note: 'Đáp án là 20', createdAt: '2026-12-18T10:00:00.000Z' }),
    report(R(2), active, { reporterLabel: 'an***@example.com', createdAt: '2026-12-17T10:00:00.000Z' }),
    report(R(3), retired, { reporterLabel: 'Lan', kind: 'wrong_proper_noun', createdAt: '2026-12-16T10:00:00.000Z' }),
  ];
  return backend;
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Điều hướng chính' });
const group = (page: Page, text: string) => page.getByRole('article').filter({ hasText: text });
const selectedRow = (page: Page) => sentenceList(page).getByRole('option', { selected: true });

test('a moderator follows the reports to the editor and resolves one with a note', async ({ browser }) => {
  const backend = backendWithReports();

  // A learner who is not a moderator has no such nav item.
  const learner = await openUser(browser, backend, false);
  await learner.page.goto('/videos');
  await expect(nav(learner.page).getByRole('link', { name: 'Cài đặt' })).toBeVisible();
  await expect(nav(learner.page).getByRole('link', { name: /Báo lỗi bài học/ })).toHaveCount(0);
  await learner.context.close();

  const { context, page } = await openUser(browser, backend, true);
  await page.goto('/videos');
  const item = nav(page).getByRole('link', { name: /^Báo lỗi bài học/ });
  await expect(item.getByTestId('nav-open-reports')).toContainText('3 báo cáo');
  await item.click();
  await expect(page).toHaveURL(/\/moderation\/reports$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Báo lỗi bài học' })).toBeVisible();

  // Grouped by sentence, newest first; the reporter label only, never an email or a user id.
  await expect(page.getByRole('article')).toHaveCount(2);
  const active = group(page, 'I am twenty years old.');
  await expect(active.getByRole('heading', { level: 2 })).toHaveText(/Small talk.*Câu 2/);
  await expect(active).toContainText('2 báo cáo');
  await expect(active.getByText('Người báo: Minh')).toBeVisible();
  await expect(active.getByText('Người báo: an***@example.com')).toBeVisible();
  await expect(active.getByText('Đáp án là 20')).toBeVisible();
  const retired = group(page, 'It is raining so');
  await expect(retired).toContainText('Đã thay đổi');
  await expect(retired).toContainText('Câu này đã được sửa; mở câu hiện tại ở cùng thời điểm.');
  await expect(retired.getByText('Người báo: Lan')).toBeVisible();
  await expect(page.getByText(/[\w.]+@(?!.*\*)[\w.]+\.\w+/)).toHaveCount(0);

  // An active sentence opens by its id.
  await active.getByRole('link', { name: 'Mở trong trình sửa' }).click();
  await expect(page).toHaveURL(`/videos/${VIDEO_ID}/edit?section=timeline&segment=${SID(2)}`);
  await expect(selectedRow(page)).toContainText('I am twenty years old.');
  await expect(selectedRow(page)).toContainText('2 báo cáo');
  await expect(page.getByRole('heading', { level: 2, name: 'Câu 2' })).toBeVisible();
  await page.goBack();

  // A retired sentence opens the active sentence at its time.
  await retired.getByRole('link', { name: 'Mở trong trình sửa' }).click();
  await expect(page).toHaveURL(`/videos/${VIDEO_ID}/edit?section=timeline&at=10.5`);
  await expect(selectedRow(page)).toContainText('It is raining so we stay home.');
  await expect(page.getByRole('heading', { level: 2, name: 'Câu 3' })).toBeVisible();
  await page.goBack();

  // Resolve Minh's report with a note: it leaves the open list and the count follows.
  const minh = active.getByRole('listitem').filter({ hasText: 'Người báo: Minh' });
  await minh.getByRole('button', { name: 'Ghi chú' }).click();
  await minh.getByRole('textbox', { name: 'Ghi chú' }).fill('Đã sửa đáp án');
  await minh.getByRole('button', { name: 'Đánh dấu đã xử lý' }).click();
  await expect(active.getByText('Người báo: Minh')).toHaveCount(0);
  expect(backend.statusPuts).toEqual([{ reportId: R(1), body: { status: 'resolved', note: 'Đã sửa đáp án' } }]);
  await expect(active).toContainText('1 báo cáo');
  await expect(active.getByText('Người báo: an***@example.com')).toBeVisible();
  await expect(item.getByTestId('nav-open-reports')).toContainText('2 báo cáo');

  // It is under "Đã xử lý", with the note.
  await page.getByRole('group', { name: 'Trạng thái' }).getByRole('button', { name: 'Đã xử lý' }).click();
  await expect(page).toHaveURL(/status=resolved/);
  await expect(page.getByRole('article')).toHaveCount(1);
  await expect(group(page, 'I am twenty years old.').getByText('Người báo: Minh')).toBeVisible();
  await expect(page.getByText('Ghi chú: Đã sửa đáp án')).toBeVisible();
  await context.close();
});
