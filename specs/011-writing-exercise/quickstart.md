# Quickstart: check the writing exercise

## 1. Setup

```bash
npm install
npm run build -w @dictation/contracts -w @dictation/grading
npm run prisma:deploy -w @dictation/api    # applies the migration; never accept a `migrate dev` reset
```

Production migration and deployment need human approval. Deploy the API before the worker.

## 2. Settings

| Setting | Default | Meaning |
|---|---|---|
| `WRITING_ENABLED` | `false` | tab, questions, drafts |
| `WRITING_REVIEW_ENABLED` | `false` | online review (FR-022) |
| `WRITING_AI_PROVIDER` | `AI_PROVIDER` | `openai` first; also `anthropic`, `gemini` |
| `WRITING_AI_API_KEY` | `AI_API_KEY` | put it in your own `.env`; never commit it |
| `WRITING_AI_MODEL` | `AI_MODEL` | review model; required when review is on |
| `WRITING_AI_EFFORT` | unset | only for reasoning models |
| `WRITING_AI_MAX_OUTPUT_TOKENS` | 8000 | |
| `WRITING_REVIEWS_PER_DAY` | 4 | read by spec 013 |
| `WRITING_NOTICE_VERSION` | `2026-12-1` | change it when the company or purpose changes |

Word targets, limits, comment counts, time limits, label thresholds and the language threshold are settings too (`common/config/config.ts`).

## 3. Automated checks

```bash
npm test -w @dictation/grading
npm run test:all -w @dictation/api
npm test -w @dictation/web
(cd apps/worker && uv run pytest)
npm run lint && npm run typecheck
```

## 4. Quality gates before the review is switched on

1. Provider's terms confirmed (training, retention) — **not done**.
2. Score evaluation on the configured model (spends money):

   ```bash
   npm run writing:eval -w @dictation/api
   ```

   Pass: same answer 3 times within 10 points or half a point; weak < middle < strong; A-4, A-5,
   A-6 and a non-English answer not scored.

3. The record of calls and the limit of all calls (spec 013) work — **not built**.

To try another model: change `WRITING_AI_MODEL` (and its price, spec 013), run the evaluation again,
and compare results, time and tokens. Another provider also needs its terms checked, and learners are asked
to agree again.

## 5. Manual scenarios

| # | Do | Expect |
|---|---|---|
| 1 | Open an A2, a B1 and a B2 lesson | A2: short only. B2: both, essay selected for a new learner |
| 2 | Write, close the page, open on another device | Text is there |
| 3 | Send before agreeing, then refuse | Notice; nothing sent; still saves |
| 4 | Send 60–100 words | Score; every mistake marked and corrected on the text; suggestions |
| 5 | Rewrite and send; open review 1 again; hide answers | New marks, progress note, both scores; old review unchanged; corrections hidden until opened |
| 6 | Send a copied, a 17-word, a Vietnamese and an off-topic text | Reason, never 0; only off-topic uses a review |
| 7 | Break the API key and send | Failed; text kept; reviews left unchanged |
| 8 | Use 4 reviews, then send from two devices with 1 left | Refused with time; only one reviewed |
| 9 | Withdraw agreement | Nothing sent; old results readable |
| 10 | Admin removes the library lesson | Text readable and deletable in `/writing`; no review |
| 11 | Report a question; replace it as moderator | Report has no learner text; old text keeps old question |
| 12 | Mark a comment wrong, delete the text | Report stays, without name |
| 13 | Open every admin and moderator page | No learner text except reported comments |
| 14 | On a phone, a lesson without a quiz | Writing tab works; essay needs a computer |
| 15 | Search the API log after 4–8 | No text, feedback or key |
| 16 | Use an AI that always fails, send again and again | No review used; at most 20 calls; every call is in the record of spec 013 |
| 17 | Use 4 reviews, change the time zone | No new review before that day ends |
| 18 | Administrator sets an account's reviews to 0 | It can write and save, but gets no review |
