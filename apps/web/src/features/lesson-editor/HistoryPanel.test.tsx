import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api';
import type { EditorApi, SegmentReportCore, TimelineHistory, TimelineSaveResponse } from './editorApi';
import { HistoryPanel } from './HistoryPanel';

const VID = '11111111-1111-4111-8111-111111111111';

const HISTORY: TimelineHistory = {
  versions: [
    {
      version: 2,
      savedAt: '2026-12-19T10:00:00Z',
      savedBy: 'admin@example.com',
      restoredFrom: null,
      summary: { unchanged: 8, changed: 1, added: 2, retired: 1 },
      sentencesBefore: 10,
      sentencesAfter: 11,
    },
    {
      version: 1,
      savedAt: '2026-12-18T10:00:00Z',
      savedBy: 'Minh',
      restoredFrom: 0,
      summary: { unchanged: 10, changed: 0, added: 0, retired: 0 },
      sentencesBefore: 10,
      sentencesAfter: 10,
    },
    {
      version: 0,
      savedAt: '2026-12-17T10:00:00Z',
      savedBy: null,
      restoredFrom: null,
      summary: { unchanged: 10, changed: 0, added: 0, retired: 0 },
      sentencesBefore: 10,
      sentencesAfter: 10,
    },
  ],
};

const RESTORED: TimelineSaveResponse = {
  version: 3,
  summary: { unchanged: 8, changed: 0, added: 1, retired: 3 },
  sentences: [],
};

function fakeApi(over: Partial<EditorApi<SegmentReportCore>> = {}): EditorApi<SegmentReportCore> {
  return {
    kind: 'admin',
    load: vi.fn(),
    saveInfo: vi.fn(),
    saveTimeline: vi.fn(),
    history: vi.fn(() => Promise.resolve(HISTORY)),
    restore: vi.fn(() => Promise.resolve(RESTORED)),
    reports: vi.fn(),
    reportCount: vi.fn(),
    setReportStatus: vi.fn(),
    ...over,
  };
}

function renderPanel(
  api: EditorApi<SegmentReportCore>,
  props: { blocked?: boolean; currentVersion?: number } = {},
) {
  const onRestored = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <HistoryPanel
        api={api}
        videoId={VID}
        currentVersion={props.currentVersion ?? 2}
        blocked={props.blocked ?? false}
        onRestored={onRestored}
      />
    </QueryClientProvider>,
  );
  return { onRestored };
}

describe('HistoryPanel (spec 005 T084, FR-027)', () => {
  it('lists the versions newest first with time, saver and summary', async () => {
    const api = fakeApi();
    renderPanel(api);
    expect(screen.getByRole('heading', { name: 'Lịch sử' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Các phiên bản' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Phiên bản 2');
    expect(rows[0]).toHaveTextContent('admin@example.com');
    expect(rows[0]).toHaveTextContent('10 → 11 câu');
    expect(rows[0]).toHaveTextContent('1 câu sửa, 2 câu thêm, 1 câu bỏ');
    expect(rows[0]).toHaveTextContent('Đang dùng');
    expect(rows[1]).toHaveTextContent('Minh');
    expect(rows[1]).toHaveTextContent('Khôi phục từ phiên bản 0');
    expect(rows[2]).toHaveTextContent('Bản gốc');
    expect(api.history).toHaveBeenCalledWith(VID, expect.anything());
  });

  it('restores an older version after a confirm', async () => {
    const user = userEvent.setup();
    const api = fakeApi();
    const { onRestored } = renderPanel(api);
    await screen.findByRole('list', { name: 'Các phiên bản' });
    // The version in use has no restore action.
    expect(screen.queryByRole('button', { name: 'Khôi phục phiên bản 2' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Khôi phục phiên bản 0' }));
    const dialog = screen.getByRole('dialog', { name: 'Khôi phục phiên bản 0?' });
    await user.click(within(dialog).getByRole('button', { name: 'Huỷ' }));
    expect(api.restore).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Khôi phục phiên bản 0' }));
    await user.click(
      within(screen.getByRole('dialog', { name: 'Khôi phục phiên bản 0?' })).getByRole('button', {
        name: 'Khôi phục phiên bản 0',
      }),
    );
    await waitFor(() => expect(onRestored).toHaveBeenCalledWith(RESTORED));
    expect(api.restore).toHaveBeenCalledWith(VID, { version: 0, baseVersion: 2 });
    expect(await screen.findByRole('status')).toHaveTextContent('Đã khôi phục phiên bản 0');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows a conflict and keeps the dialog closed', async () => {
    const user = userEvent.setup();
    const conflict = new ApiError(409, {
      type: 'urn:dictation:problem:timeline_conflict',
      title: 'timeline_conflict',
      status: 409,
      savedAt: '2026-12-19T11:00:00Z',
      savedBy: 'Minh',
    } as ConstructorParameters<typeof ApiError>[1]);
    const api = fakeApi({ restore: vi.fn(() => Promise.reject(conflict)) });
    const { onRestored } = renderPanel(api);
    await user.click(await screen.findByRole('button', { name: 'Khôi phục phiên bản 1' }));
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Khôi phục phiên bản 1' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Bài này vừa được Minh sửa lúc');
    expect(onRestored).not.toHaveBeenCalled();
  });

  it('asks to save or discard the draft first', async () => {
    renderPanel(fakeApi(), { blocked: true });
    expect(await screen.findByRole('button', { name: 'Khôi phục phiên bản 1' })).toBeDisabled();
    expect(screen.getByText('Lưu hoặc bỏ thay đổi trước khi khôi phục.')).toBeInTheDocument();
  });

  it('shows the history without restore actions when the api cannot restore (moderator)', async () => {
    renderPanel(fakeApi({ kind: 'moderator', restore: undefined }));
    await screen.findByRole('list', { name: 'Các phiên bản' });
    expect(screen.queryByRole('button', { name: /Khôi phục phiên bản/ })).not.toBeInTheDocument();
  });

  it('says when the history cannot be loaded', async () => {
    renderPanel(fakeApi({ history: vi.fn(() => Promise.reject(new Error('x'))) }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được lịch sử.');
  });
});
