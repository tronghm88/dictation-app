import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { createApiClient } from '../../api';
import type { NotebookEntry, VocabItem } from '../../api';
import { json, mockBackend } from '../../test/renderApp';
import { VocabPanel } from './VocabPanel';

const SEG = 'bbbbbbbb-0000-4000-8000-000000000001';
const SENTENCE = 'She gave up smoking last year.';

const vocab: VocabItem[] = [
  {
    id: 'v-1',
    type: 'phrasal_verb',
    text: 'gave up',
    lemma: 'give up',
    wordFrom: 1,
    wordTo: 2,
    pos: 'verb',
    meaningEn: 'to stop doing something',
    meaningVi: 'từ bỏ',
    cefr: 'B1',
  },
  {
    id: 'v-2',
    type: 'word',
    text: 'smoking',
    lemma: 'smoking',
    wordFrom: 3,
    wordTo: 3,
    pos: 'noun',
    meaningEn: 'the habit of smoking cigarettes',
    meaningVi: 'việc hút thuốc',
    cefr: 'A2',
  },
];

const entry = (over: Partial<NotebookEntry> = {}): NotebookEntry => ({
  sourceRemoved: false,
  id: 'n-1',
  vocabItemId: 'v-1',
  segmentId: SEG,
  videoId: 'vid-1',
  videoTitle: 'Small talk',
  text: 'gave up',
  note: null,
  meaningEn: 'to stop doing something',
  meaningVi: 'từ bỏ',
  sentenceText: SENTENCE,
  createdAt: '2026-12-10T10:00:00Z',
  card: { id: 'c-1', box: 1, dueAt: '2026-12-11T10:00:00Z' },
  ...over,
});

function setup(
  props: { done: boolean; showSentence?: boolean },
  routes: Parameters<typeof mockBackend>[0] = {},
) {
  const fetch = mockBackend({ 'GET /notebook': [json(200, [])], ...routes });
  const api = createApiClient({ fetch });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <VocabPanel
        api={api}
        segmentId={SEG}
        sentence={SENTENCE}
        vocab={vocab}
        done={props.done}
        showSentence={props.showSentence ?? true}
      />
    </QueryClientProvider>,
  );
  return { fetch };
}

const posts = (fetch: ReturnType<typeof mockBackend>) =>
  fetch.mock.calls
    .filter(([u, init]) => u === '/api/notebook' && init.method === 'POST')
    .map(([, init]) => JSON.parse(String(init.body)) as unknown);

/** Selects `phrase` inside the sentence shown by the panel, like a mouse drag. */
function selectInSentence(phrase: string) {
  const sentence = screen.getByTestId('vocab-sentence');
  const textNode = sentence.firstChild;
  if (!textNode || textNode.nodeType !== Node.TEXT_NODE) throw new Error('sentence text node');
  const start = SENTENCE.indexOf(phrase);
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, start + phrase.length);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  fireEvent.mouseUp(sentence);
}

describe('VocabPanel (T094, US4)', () => {
  it('shows no vocabulary before the sentence is completed or skipped (FR-052)', () => {
    const { fetch } = setup({ done: false });
    expect(screen.queryByText('gave up')).not.toBeInTheDocument();
    expect(screen.queryByText('từ bỏ')).not.toBeInTheDocument();
    expect(screen.queryByText(SENTENCE)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Lưu/ })).not.toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows each item with type, part of speech, CEFR and meanings in English and Vietnamese after completion', async () => {
    setup({ done: true });
    const list = screen.getByRole('list', { name: 'Từ vựng của câu' });
    const items = within(list).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('gave up');
    expect(items[0]).toHaveTextContent('Cụm động từ');
    expect(items[0]).toHaveTextContent('verb');
    expect(items[0]).toHaveTextContent('B1');
    expect(items[0]).toHaveTextContent('to stop doing something');
    expect(items[0]).toHaveTextContent('từ bỏ');
    expect(items[1]).toHaveTextContent('Từ');
    expect(items[1]).toHaveTextContent('A2');
    expect(items[1]).toHaveTextContent('việc hút thuốc');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu "gave up" vào sổ' })).toBeEnabled());
  });

  it('"+" saves the item to the notebook and shows it as saved', async () => {
    const user = userEvent.setup();
    const { fetch } = setup({ done: true }, { 'POST /notebook': [json(201, entry())] });
    await user.click(await screen.findByRole('button', { name: 'Lưu "gave up" vào sổ' }));
    expect(await screen.findByRole('button', { name: 'Đã lưu "gave up"' })).toBeDisabled();
    expect(posts(fetch)).toEqual([{ vocabItemId: 'v-1' }]);
    // The other item can still be saved.
    expect(screen.getByRole('button', { name: 'Lưu "smoking" vào sổ' })).toBeEnabled();
  });

  it('marks items already in the notebook as saved', async () => {
    setup({ done: true }, { 'GET /notebook': [json(200, [entry()])] });
    expect(await screen.findByRole('button', { name: 'Đã lưu "gave up"' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Lưu "smoking" vào sổ' })).toBeEnabled();
  });

  it('saves a phrase selected in the completed sentence after confirmation', async () => {
    const user = userEvent.setup();
    const { fetch } = setup(
      { done: true },
      {
        'POST /notebook': [
          json(
            201,
            entry({ id: 'n-2', vocabItemId: null, text: 'last year', meaningEn: null, meaningVi: null }),
          ),
        ],
      },
    );
    selectInSentence('last year');
    const confirm = await screen.findByRole('button', { name: 'Lưu cụm "last year" vào sổ' });
    expect(posts(fetch)).toEqual([]);
    await user.click(confirm);
    expect(await screen.findByText('Đã lưu "last year" vào sổ từ vựng.')).toBeInTheDocument();
    expect(posts(fetch)).toEqual([{ segmentId: SEG, text: 'last year' }]);
  });

  it('shows a message when the selected phrase is not in the sentence (422)', async () => {
    const user = userEvent.setup();
    setup(
      { done: true },
      {
        'POST /notebook': [
          json(
            422,
            {
              type: 'urn:dictation:problem:phrase_not_in_sentence',
              title: 'Unprocessable Entity',
              status: 422,
              code: 'phrase_not_in_sentence',
            },
            'application/problem+json',
          ),
        ],
      },
    );
    selectInSentence('smoking last');
    await user.click(await screen.findByRole('button', { name: 'Lưu cụm "smoking last" vào sổ' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Cụm từ này không có trong câu.');
  });

  it('ignores a selection outside the sentence', () => {
    setup({ done: true });
    const outside = document.createElement('p');
    outside.textContent = 'last year outside';
    document.body.appendChild(outside);
    const range = document.createRange();
    range.selectNodeContents(outside);
    window.getSelection()?.removeAllRanges();
    window.getSelection()?.addRange(range);
    fireEvent.mouseUp(outside);
    expect(screen.queryByRole('button', { name: /Lưu cụm/ })).not.toBeInTheDocument();
    outside.remove();
  });
});
