import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Card } from '../../api';
import { json, mockBackend, noContent, problem, renderApp } from '../../test/renderApp';

const card = (n: number, over: Partial<Card> = {}): Card => ({
  id: `c-${n}`,
  box: 1,
  dueAt: '2026-12-09T10:00:00Z',
  front: `word ${n}`,
  meaningEn: `meaning ${n}`,
  meaningVi: `nghĩa ${n}`,
  sentenceText: `Sentence with word ${n}.`,
  ...over,
});

function backend(cards: Card[], extra: Parameters<typeof mockBackend>[0] = {}) {
  return mockBackend({
    'POST /auth/refresh': [json(200, { accessToken: 'tok' })],
    'GET /cards/due': [json(200, cards)],
    'POST /reviews': (init) => {
      const body = JSON.parse(String(init.body)) as { cardId: string; remembered: boolean };
      return json(200, { ...card(1), id: body.cardId, box: body.remembered ? 2 : 1 });
    },
    ...extra,
  });
}

const reviews = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls
    .filter(([u, init]) => u === '/api/reviews' && init.method === 'POST')
    .map(([, init]) => JSON.parse(String(init.body)) as unknown);

describe('FlashcardsPage (T102, US4)', () => {
  it('shows only the text on the front; flipping shows meanings and the source sentence', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards', backend([card(1), card(2)]));
    expect(await screen.findByText('word 1')).toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
    expect(screen.queryByText('meaning 1')).not.toBeInTheDocument();
    expect(screen.queryByText('Sentence with word 1.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Nhớ' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Lật thẻ' }));
    const back = screen.getByTestId('flashcard-back');
    expect(back).toHaveTextContent('meaning 1');
    expect(back).toHaveTextContent('nghĩa 1');
    expect(back).toHaveTextContent('Sentence with word 1.');
    expect(screen.getByRole('button', { name: 'Nhớ' })).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Quên' })).toBeInTheDocument();
  });

  it('tapping the card flips it', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards', backend([card(1)]));
    await user.click(await screen.findByTestId('flashcard'));
    expect(screen.getByTestId('flashcard-back')).toHaveTextContent('meaning 1');
  });

  it('answering posts the review and moves to the next card, then shows the finished state', async () => {
    const user = userEvent.setup();
    const fetch = backend([card(1), card(2)]);
    renderApp('/flashcards', fetch);
    await user.click(await screen.findByRole('button', { name: 'Lật thẻ' }));
    await user.click(screen.getByRole('button', { name: 'Nhớ' }));
    expect(await screen.findByText('word 2')).toBeInTheDocument();
    expect(screen.getByText('2/2')).toBeInTheDocument();
    expect(screen.queryByTestId('flashcard-back')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Lật thẻ' }));
    await user.click(screen.getByRole('button', { name: 'Quên' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Bạn đã ôn xong 2 thẻ: nhớ 1, quên 1.');
    expect(reviews(fetch)).toEqual([
      { cardId: 'c-1', remembered: true },
      { cardId: 'c-2', remembered: false },
    ]);
  });

  it('supports the keyboard: Space flips, 2 remembers, 1 forgets', async () => {
    const user = userEvent.setup();
    const fetch = backend([card(1), card(2)]);
    renderApp('/flashcards', fetch);
    await screen.findByText('word 1');
    (document.activeElement as HTMLElement | null)?.blur();
    await user.keyboard(' ');
    expect(screen.getByTestId('flashcard-back')).toBeInTheDocument();
    await user.keyboard('2');
    expect(await screen.findByText('word 2')).toBeInTheDocument();
    await user.keyboard(' ');
    await user.keyboard('1');
    await screen.findByText(/Bạn đã ôn xong/);
    expect(reviews(fetch)).toEqual([
      { cardId: 'c-1', remembered: true },
      { cardId: 'c-2', remembered: false },
    ]);
  });

  it('shows a manual phrase without meanings on the back', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards', backend([card(1, { meaningEn: null, meaningVi: null })]));
    await user.click(await screen.findByRole('button', { name: 'Lật thẻ' }));
    expect(screen.getByTestId('flashcard-back')).toHaveTextContent('Cụm tự thêm, chưa có nghĩa.');
  });

  it('keeps the card and shows an error when the answer cannot be saved', async () => {
    const user = userEvent.setup();
    renderApp('/flashcards', backend([card(1), card(2)], { 'POST /reviews': [problem(503, 'Down')] }));
    await user.click(await screen.findByRole('button', { name: 'Lật thẻ' }));
    await user.click(screen.getByRole('button', { name: 'Nhớ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không lưu được câu trả lời.');
    expect(screen.getByText('word 1')).toBeInTheDocument();
    expect(screen.getByText('1/2')).toBeInTheDocument();
  });

  it('shows an empty state when no card is due', async () => {
    renderApp('/flashcards', backend([]));
    expect(await screen.findByText(/Không có thẻ nào đến hạn ôn/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Lật thẻ' })).not.toBeInTheDocument();
  });

  it('"check again" loads the due list again after a finished session', async () => {
    const user = userEvent.setup();
    const fetch = backend([], { 'GET /cards/due': [json(200, [card(1)]), json(200, [card(3)])] });
    renderApp('/flashcards', fetch);
    await user.click(await screen.findByRole('button', { name: 'Lật thẻ' }));
    await user.click(screen.getByRole('button', { name: 'Nhớ' }));
    await user.click(await screen.findByRole('button', { name: 'Kiểm tra thẻ đến hạn' }));
    expect(await screen.findByText('word 3')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('1/1')).toBeInTheDocument());
  });
});

describe('active study time (001 US7, T132)', () => {
  it('reports the review time, and stops when no card is left', async () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    try {
      const fetch = backend([card(1)], { 'POST /activity': [noContent()] });
      const { unmount } = renderApp('/flashcards', fetch);
      fireEvent.pointerDown(await screen.findByRole('button', { name: 'Lật thẻ' }));
      now += 20_000;
      fireEvent.click(screen.getByRole('button', { name: 'Lật thẻ' }));
      fireEvent.click(screen.getByRole('button', { name: 'Nhớ' }));
      await screen.findByText(/Bạn đã ôn xong/);
      fireEvent.pointerDown(document.body);
      now += 50_000;
      unmount();
      const sent = fetch.mock.calls.filter(([u]) => u === '/api/activity');
      expect(sent.map(([, init]) => JSON.parse(String(init.body)) as unknown)).toEqual([
        { activeSeconds: 20, kind: 'flashcards' },
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
