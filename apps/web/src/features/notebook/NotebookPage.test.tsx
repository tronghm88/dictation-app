import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { NotebookEntry } from '../../api';
import { json, mockBackend, problem, renderApp } from '../../test/renderApp';

const DAY = 24 * 60 * 60 * 1000;

const entry = (over: Partial<NotebookEntry> = {}): NotebookEntry => ({
  sourceRemoved: false,
  id: 'n-1',
  vocabItemId: 'v-1',
  segmentId: 's-1',
  videoId: 'vid-1',
  videoTitle: 'Small talk',
  text: 'gave up',
  note: null,
  meaningEn: 'to stop doing something',
  meaningVi: 'từ bỏ',
  sentenceText: 'She gave up smoking last year.',
  createdAt: '2026-12-10T10:00:00Z',
  card: { id: 'c-1', box: 2, dueAt: new Date(Date.now() + 3 * DAY).toISOString() },
  ...over,
});

const backend = (notebook: Response[]) =>
  mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    'GET /notebook': notebook,
  });

describe('NotebookPage (T101, US4)', () => {
  it('lists entries with text, meanings, source sentence, video, box and next review', async () => {
    const manual = entry({
      id: 'n-2',
      vocabItemId: null,
      text: 'last year',
      meaningEn: null,
      meaningVi: null,
      videoId: 'vid-2',
      videoTitle: null,
      card: { id: 'c-2', box: 1, dueAt: new Date(Date.now() - DAY).toISOString() },
    });
    renderApp('/notebook', backend([json(200, [manual, entry()])]));
    const list = await screen.findByRole('list', { name: 'Các mục trong sổ' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);

    // Newest first, as the api returns them.
    expect(items[0]).toHaveTextContent('last year');
    expect(items[0]).toHaveTextContent('Tự thêm');
    expect(within(items[0]!).getByTestId('card-state')).toHaveTextContent('Hộp 1/5 · Đến hạn ôn');
    expect(within(items[0]!).getByRole('link', { name: 'Video' })).toHaveAttribute('href', '/videos/vid-2');

    expect(items[1]).toHaveTextContent('gave up');
    expect(items[1]).toHaveTextContent('to stop doing something');
    expect(items[1]).toHaveTextContent('từ bỏ');
    expect(items[1]).toHaveTextContent('She gave up smoking last year.');
    expect(within(items[1]!).getByRole('link', { name: 'Small talk' })).toHaveAttribute(
      'href',
      '/videos/vid-1',
    );
    expect(within(items[1]!).getByTestId('card-state')).toHaveTextContent(
      /Hộp 2\/5 · Ôn lại \d{1,2}\/\d{1,2}\/\d{4}/,
    );

    expect(screen.getByRole('link', { name: 'Ôn thẻ (1 đến hạn)' })).toHaveAttribute('href', '/flashcards');
  });

  it('shows an empty state', async () => {
    renderApp('/notebook', backend([json(200, [])]));
    expect(await screen.findByText(/Sổ còn trống/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Ôn thẻ/ })).not.toBeInTheDocument();
  });

  it('shows an error with a retry', async () => {
    renderApp('/notebook', backend([problem(500, 'Boom'), json(200, [entry()])]));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tải được sổ từ vựng.');
    screen.getByRole('button', { name: 'Thử lại' }).click();
    expect(await screen.findByText('gave up')).toBeInTheDocument();
  });
});

describe('NotebookPage removed source (spec 004 US5, T066)', () => {
  it('keeps the entry and shows lesson.removed instead of a source link', async () => {
    const removed = { ...entry({ id: 'n-3', videoId: 'vid-3', videoTitle: 'Old library talk' }), sourceRemoved: true };
    renderApp('/notebook', backend([json(200, [removed, entry()])]));
    const items = within(await screen.findByRole('list', { name: 'Các mục trong sổ' })).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('She gave up smoking last year.');
    expect(within(items[0]!).getByTestId('source-removed')).toHaveTextContent(
      'Old library talk · Bài học này đã bị gỡ.',
    );
    expect(within(items[0]!).queryByRole('link')).not.toBeInTheDocument();
    expect(within(items[1]!).getByRole('link', { name: 'Small talk' })).toBeInTheDocument();
  });
});
