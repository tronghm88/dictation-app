# Quickstart: Listening Quiz

How to deploy and check the feature. Contracts: [contracts/](./contracts/). Data:
[data-model.md](./data-model.md).

## 1. Deploy order (production steps need human approval)

1. Back up the database, then `npm run prisma:deploy -w apps/api` (migration
   `<ts>_listening_quiz`).
2. Deploy api and web with `QUIZ_ENABLED=false`.
3. Update the worker on the Mac mini (an old api answers 422 to the new job type, so the api goes
   first).
4. Review quality on real lessons (step 3 below).
5. Set `QUIZ_ENABLED=true`. The sweeper queues a `create_quiz` job for every ready lesson.
   At 118 ready lessons and 50 jobs a day this takes about 3 days, and new lessons wait behind.

Rollback: set `QUIZ_ENABLED=false`. Dictation does not depend on the quiz tables.

## 2. Automated checks

```bash
npm test && npm run lint && npm run typecheck && npm run build
npm run test:integration -w apps/api          # needs Docker
npm run e2e -w apps/web
(cd apps/worker && uv run pytest && uv run ruff check . && uv run python scripts/gen_models.py --check)
```

## 3. Quality and speed gate (SC-003, SC-004, SC-005)

Two commands. Both files hold lesson content: keep them on this machine, outside the repository
(both commands refuse a path inside it), and delete them when the review is done.

```bash
# 1. Export lessons from the local database (needs DATABASE_URL; read-only). Without --id it takes
#    the ready library lessons, oldest first. Only library lessons can be exported. The --out file
#    must not exist yet.
mkdir -p ~/quiz-review
npm run quiz:export -w apps/api -- --out ~/quiz-review/lessons.json --limit 10

# 2. Build their quizzes with the local model (llmModel of the worker config, about 8 GB of RAM).
#    Writes ~/quiz-review/review-<time>.md; prints counts and timings only.
(cd apps/worker && uv run python -m worker.pipeline.quiz_eval \
  --input ~/quiz-review/lessons.json --out ~/quiz-review)
```

`quiz_eval` uses the default `QUIZ_*` values of research R12. `--guess-runs 0..5` changes the
strictness of the guess check (for the decision of task T033), `--model <name>` tries another
model. Exit code: 0 done, 1 the model did not answer for some lesson, 2 bad arguments or input.

The review needs at least 10 lessons of different levels and at least 100 questions, checked
against the audio. The review file has a tick box per question and per lesson, and lists the
dropped questions with the reason. Pass: ≥ 90% have one defensible answer proved by the evidence
and cannot be answered without listening; ≥ 80% of quizzes fit the level.

## 4. Manual checks

| # | Do | Expect |
|---|---|---|
| 1 | Prepare a new 5-minute lesson | quiz tab shows 6 questions (B1), no captions or transcript |
| 2 | Listen 1; try to click the video, seek, change speed | nothing moves |
| 3 | Refresh during listen 1, then on a second device | resumes at the same place; still "Lượt 1/2" |
| 4 | Listen 2, change 2 answers, use 3 short parts, try a 4th | 4th refused |
| 5 | Submit with 1 blank | confirm dialog; two scores; transcript shown |
| 6 | Browser network log before submit | no `answerIdx`, `correct` or `evidence` in any response |
| 7 | Switch to dictation and type | dictation as before; tab remembered after reload |
| 8 | Phone | quiz works; dictation tab says use a computer |
| 9 | Report a question; accept it as moderator | question gone; old scores change; reports view shows no answers |
| 10 | Edit a question; open an old result | old result unchanged |
| 11 | Listen 3 minutes without touching the screen | study minutes increase |
