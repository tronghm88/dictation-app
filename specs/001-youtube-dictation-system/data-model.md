# Data Model: YouTube Dictation System (Phase A)

**Feature**: `001-youtube-dictation-system` | **Date**: 2026-12-05
**Store**: Postgres 16 (only store, PRD §8). Times in video are seconds as `double precision`.
Timestamps are `timestamptz`. IDs are UUID v7 unless noted.

**Global rules**
- Every business table has `user_id` (directly, or through a parent that has it and is always
  joined in queries). All repository queries require `userId` (Principle III).
- Changes from PRD §8.1 are marked **[new]** or **[changed]** with the reason.

---

## 1. Accounts and devices

### `users`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| email | citext unique | |
| password_hash | text | Argon2id |
| timezone | text | IANA name, default `Asia/Ho_Chi_Minh` (F-39) |
| settings | jsonb | overrides of config defaults (§7) and `locale` (`vi` default, `en`); validated by schema on write |
| created_at | timestamptz | |

### `refresh_tokens` **[new]** (R5)
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| token_hash | text unique | SHA-256 |
| expires_at, revoked_at, created_at | timestamptz | rotation: old row revoked on use |

### `devices`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| name | text | e.g. "Mac mini" |
| token_hash | text unique | SHA-256 of opaque token; scope `ingest` only |
| last_seen_at | timestamptz null | updated on each ingest call |
| revoked_at | timestamptz null | non-null → every ingest call returns 401 |
| created_at | timestamptz | |

### `device_auth_requests` **[new]** (R5, device flow)
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| device_code_hash | text unique | |
| user_code | text unique | 8 chars, shown to the learner |
| device_name | text | |
| user_id | uuid null | set on confirm |
| status | enum `pending, confirmed, consumed, expired` | |
| expires_at | timestamptz | 10 min |

State: `pending → confirmed → consumed` (token issued once), or `pending → expired`.

---

## 2. Videos, jobs and prepared content

### `videos`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| youtube_id | text | 11 chars `[A-Za-z0-9_-]`; **unique (user_id, youtube_id)** (F-02) |
| title | text null | filled by result |
| duration_s | double null | |
| status | enum `queued, processing, ready, failed` **[new column]** | derived from latest transcribe job, stored for fast list (F-03) |
| last_error | text null **[new]** | latest job error (NFR-10) |
| pipeline_version | text null | from result |
| created_at, updated_at | timestamptz | |

### `jobs`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| type | enum `transcribe` **[changed]** | only worker job type after constitution 2.0.0; enum kept for future types |
| ref_id | uuid | `videos.id` |
| status | enum `queued, processing, done, failed` | |
| attempts | int default 0 | max 3 (config) |
| error | text null | |
| locked_at | timestamptz null | |
| device_id | uuid null FK devices | |
| created_at, updated_at | timestamptz | |

Index: `(user_id, status, type, created_at)`.

State transitions:
```
queued ──claim──▶ processing ──result──▶ done
   ▲                  │  └──fail (attempts<3)──▶ queued
   └──reaper (>2h, attempts<3)──┘  └──fail/reaper (attempts≥3)──▶ failed
```
`videos.status` follows its transcribe job: queued/processing/ready(=done)/failed.

### `words`
| Column | Type | Rules |
|---|---|---|
| video_id | uuid PK FK videos | |
| data | jsonb | `[{w, start, end, score}]`; server-side only, never sent to the web client (clarification Q4) |

### `segments`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| video_id | uuid FK videos | |
| idx | int | unique (video_id, idx), 0-based |
| start, end | double | `0 ≤ start < end ≤ duration_s`; padding is applied at play time, not stored |
| text | text | recognised text |
| edited_text | text null | learner correction; any word count allowed (FR-030) |
| translation_vi | text null **[new]** | from worker (clarification Q1, FR-013a) |
| word_from, word_to | int | indexes into `words.data` |
| speech_rate | double | words per second (F-32) |
| low_confidence_word_idx | int[] **[new]** | word positions in `text` with score below config threshold (F-17) |
| proper_nouns | text[] **[new]** | hint chips for H-09, produced by the worker |

Grading uses `coalesce(edited_text, text)`.

### `segment_reports` **[new]** (FR-029, H-09)
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| segment_id | uuid FK segments | |
| kind | enum `wrong_answer, wrong_proper_noun` | |
| note | text null | ≤ 500 chars |
| created_at | timestamptz | |

### `vocab_items`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| segment_id | uuid FK segments | |
| type | enum `word, collocation, phrasal_verb, idiom` | |
| text, lemma | text | |
| word_range | int4range | positions of the whitespace-separated words of `segments.text`; the item's normalised tokens must appear in order in the range, which starts with the first and ends with the last of them (F-22; re-checked by the api at ingest) |
| pos | text | |
| meaning_en, meaning_vi | text | |
| cefr | enum `A1..C2` null | |

Visibility rule (FR-030a): if `edited_text` is set, an item is returned only when its normalised
tokens appear in order in the normalised `edited_text` (`packages/grading`).

---

## 3. Notebook and flashcards

### `notebook_entries`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| vocab_item_id | uuid null FK vocab_items `ON DELETE SET NULL` | null for manual entries (F-25); set to null when a new worker result replaces the vocabulary (the entry keeps its text and its copied meanings) |
| meaning_en, meaning_vi | text null | copied from the vocabulary item when the entry is saved, so they survive a new worker result; null for a manual phrase |
| segment_id | uuid FK segments | source sentence (F-24) |
| text | text | |
| note | text null | |
| created_at | timestamptz | unique (user_id, vocab_item_id) when vocab_item_id not null; a manual phrase of the same sentence with the same text (case and spaces ignored) is not saved twice (api check) |

### `cards`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| entry_id | uuid unique FK notebook_entries | one card per entry (one card type, F-27) |
| box | smallint 1–5 (CHECK) | new card = 1, due at once |
| due_at | timestamptz | `reviewed_at + interval[box]`, intervals from config (default 1,2,4,8,16 days) |

### `reviews`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| card_id | uuid FK cards | |
| remembered | boolean | true → `box = min(box+1, 5)`; false → `box = 1` (F-26) |
| reviewed_at | timestamptz | |

---

## 4. Practice and statistics

### `practice_sessions`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| video_id | uuid FK videos | |
| started_at, ended_at | timestamptz | ended_at null while open |

### `lesson_progress` **[new]** (F-18, FR-032)
| Column | Type | Rules |
|---|---|---|
| user_id, video_id | uuid, PK (user_id, video_id) | |
| current_segment_idx | int | |
| pass_started_at | timestamptz null **[new]** | start of the current pass, set by "restart lesson" (`POST /videos/{videoId}/restart`, FR-032a) together with `current_segment_idx = 0`; null = never restarted. The lesson's `segmentStatus`, `segmentScore`, `openAttempt` and `lessonCompleted` use only attempts with `started_at >= pass_started_at` (all attempts when null). No attempt is changed or deleted by a restart. |
| updated_at | timestamptz | last write wins across devices |

### `segment_attempts` **[changed]** (clarifications Q2, Q3, Q4)
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| session_id | uuid FK practice_sessions | |
| segment_id | uuid FK segments | |
| status | enum `in_progress, completed, skipped, revealed` **[new]** | at most one `in_progress` per (user, segment) in the current pass; an attempt left `in_progress` before a restart stays as it is and is not resumed |
| replays_full | int | first play not counted (H-01) |
| replays_partial | int | |
| partial_ranges | jsonb **[changed]** | `[{from_s, to_s}]` time ranges, not word ranges |
| submits | int | checks (Enter) |
| hint_level | smallint 0–4 **[new]** | restored on resume (FR-032b) |
| revealed_word_idx | int[] **[new]** | indexes of the ORIGINAL words of `coalesce(edited_text, text)` (`displayWords` of `packages/grading`: whitespace-separated words with a letter or digit), not normalised tokens (owner decision 2026-12-10); the api refuses an index outside the sentence (422) and drops stored ones on the next save; restored on resume; the score counts them |
| hints_used | jsonb | `[{level, at}]` and reveals (F-14) |
| time_spent_ms | int | |
| first_submit_accuracy | real null | 0–1 |
| score | smallint null **[new]** | computed by api with `packages/grading` (H-11) |
| started_at, ended_at | timestamptz | `started_at` is set by the api clock, like `lesson_progress.pass_started_at`, so pass membership is a plain comparison |

Typed text is **not** stored while in progress (clarification Q3). The final typed text is sent
once with completion so the api can compute `word_errors` and `score`; it is stored only as
`word_errors.typed` values.

State: `in_progress → completed | skipped | revealed` (terminal). Redo = new row (Q2).

### `word_errors`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| attempt_id | uuid FK segment_attempts | |
| word_index | int | position in the graded answer |
| expected, typed | text | typed may be empty for `missing` |
| error_type | enum `missing, extra, wrong_word, missing_function_word, inflection, word_boundary, spelling` **[changed]** | computed by api with simple rules (FR-061, research R10); no `sound_alike` |

Errors are computed from the **first** submit of the attempt, matching `first_submit_accuracy`.

### `lesson_completions` **[new]** (clarification Q2, FR-072)
| Column | Type | Rules |
|---|---|---|
| user_id, video_id | uuid, PK (user_id, video_id) | first completion only |
| completed_at | timestamptz | time of the last sentence |
| local_date | date | in the user's time zone |

The migration fills both tables from practice done before it (owner decision 2026-12-16): a lesson
is completed when every sentence had a finished attempt; active time was not measured, so it is 0.

### `daily_activity`
| Column | Type | Rules |
|---|---|---|
| user_id, date | PK | date in the user's time zone (F-39) |
| active_seconds | int **[changed]** | seconds are stored; minutes are derived |
| lessons_completed | int | incremented only by a new `lesson_completions` row |
| sentences_done | int | |
| cards_reviewed | int | |
| qualified | boolean | `active_seconds ≥ 30×60` or `lessons_completed ≥ 1` (thresholds from config) |

---

## 5. Reports

### `reports`
| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| user_id | uuid FK users | |
| scope | enum `lesson, week, month` | |
| ref_id | uuid null | video id for lesson reports |
| period_start, period_end | date **[new]** | first and last local day; the completion day for a lesson report |
| input | jsonb | aggregates, hardest segment IDs and top error pairs `{ref, expected, typed, errorType, count}` (F-35, FR-065a) |
| rule_insights | jsonb **[new]** | `[{code, params}]` chosen by code rules (FR-066a) |
| ai_insights | jsonb null **[new]** | `[{code, pairRefs?, value?}]` validated AI codes (FR-066b) |
| status | enum `ready` **[new]** | a report is created ready with rule insights |
| ai_status | enum `pending, ready, unavailable, disabled` **[new]** | `reports` is the work queue for the AI step (research R12) |
| provider | text null **[new]** | AI provider of `ai_insights`, e.g. `anthropic`, `openai`, `gemini` (FR-068) |
| model | text null **[new]** | model id reported by the provider |
| prompt_version | text null **[new]** | e.g. `report-v1`; also identifies the insight catalogue version |
| ai_attempts | smallint default 0 **[new]** | max 3 |
| ai_error | text null **[new]** | last provider/validation error, API key redacted |
| ai_next_attempt_at | timestamptz null **[new]** | backoff |
| created_at, updated_at | timestamptz | unique (user_id, scope, ref_id, period_start), NULLS NOT DISTINCT |

---

## 6. Entity relationships (summary)

```
users 1─* devices, refresh_tokens, videos, jobs, notebook_entries, practice_sessions,
          lesson_progress, lesson_completions, daily_activity, reports
videos 1─1 words ; videos 1─* segments 1─* vocab_items
segments 1─* notebook_entries 1─1 cards 1─* reviews
practice_sessions 1─* segment_attempts 1─* word_errors
```

---

## 7. Configuration defaults (Principle VII)

Defaults live in `packages/grading/src/config.ts` (learning logic, shared by web and api) and
`apps/api/src/config` (server logic). `users.settings` may override the learner-facing values.

| Key | Default | Source |
|---|---|---|
| `hint.replaysPerLevel` | `[2, 2, 2, 2]` (cumulative 2/4/6/8; the same steps count wrong checks, separately) — changed 2026-12-23, #20261223-102117; was `[5, 3, 3, 3]` | PRD §4.4 |
| `score.replayPenalty`, `score.revealPenalty`, `score.min` | 3, 10, 10 | H-11 |
| `nearMiss.maxDistance` | ≤5 letters: 1; longer: 2 | H-06 |
| `nearMiss.minWordLen` | 3 — words of 1–2 letters are never near-misses ("in" for "on" is another word; marking it gives the word away; as in prototype v6.2). Owner decision 2026-12-10 | H-06 |
| `player.padMs` | 200 (150–250); never past the middle of the silence to the neighbouring sentence (FR-021, #20261211-165505) | F-10 |
| `player.minRangeS` | 0.5 | clarification Q4 |
| `asr.lowConfidenceScore` | 0.3 (measured 2026-12-08 on 1170 words: 0.5 faded words in 36% of sentences, 0.3 in 13%; recheck in T012) | F-17, `apps/worker/spikes/asr_align.md` |
| `asr.tailMinMeanScore` (worker) | 0.3 — drop a trailing sentence with a lower mean alignment score (hallucinated tail) | `apps/worker/spikes/asr_align.md` |
| `segmentation.pauseS`, `maxWords`, `maxSeconds` | 0.6, 30, 15 (was 15, 8; changed 2026-12-11, #20261211-165505: owner accepts longer sentences over cuts inside a phrase) | PRD §7 |
| `segmentation.cutPauseS` (worker) | 0.15 — among cuts of the same kind, one with this much silence wins (FR-014a, #20261211-165505) | owner decision 2026-12-11 |
| `segmentation.tightGapS` (worker) | 0.08 — boundaries with less silence are logged (FR-014b, #20261211-165505) | owner decision 2026-12-11 |
| `segmentation.endTrimMaxGapS` (worker) | 0.05 — boundaries with less silence get the end of the sentence trimmed from the audio; 0 = off (FR-014c) | owner decision 2026-12-23 |
| `segmentation.endTrimSilenceDb`, `endTrimTailS`, `endTrimMinWordS` (worker) | −20 dB below the word's loudest frame, 0.04 s kept after the last loud frame, the word keeps at least 0.08 s (FR-014c) | owner decision 2026-12-23 |
| `segmentation.noCutAfter` (worker) | built-in English list (articles, determiners, possessives, prepositions, "to") | `apps/worker/spikes/asr_align.md` |
| `worker.dailyVideoLimit` | 1 | PRD §7 |
| `jobs.stuckAfterH`, `jobs.maxAttempts` | 2, 3 | PRD §7 |
| `streak.minActiveMinutes`, `streak.minLessons`, `streak.idleGapS` | 10 (was 30; changed by spec 010), 1, 120 | F-38 |
| `leitner.intervalsDays` | `[1, 2, 4, 8, 16]` (api server defaults; `users.settings.leitner.intervalsDays` overrides with 5 positive whole numbers) | F-26 |
| `reports.insightThresholds` | accuracy Δ 5 pts; function words 20%; inflection 15%; boundary 10%; fast speech 3 w/s, Δ 15 pts, at least 3 sentences each | FR-066a, research R12 |
| `reports.minPairCount` | 2 | FR-065a |
| `stats.defaultDays`, `stats.hardestSentences` | 84, 10 | FR-063 |
| `streak.flushS`, `streak.heatmapDays` | 60, 365 | FR-071, FR-074 |
| `reports.topErrorPairs`, `reports.practiceSentences` | 20, 5 | FR-065a, research R12 |
