# Tasks: Shadowing Practice (recording only)

**Input**: `specs/008-shadowing-practice/` (plan.md, spec.md, research.md, data-model.md,
contracts/api-delta.md, contracts/ui.md, quickstart.md)

**Tests**: included. Constitution IV requires failing tests first for streak rules, and the plan
asks for tests first for the recorder and the store. Run each test task and see it fail before the
implementation task that follows.

**Shorthand**: `S/` = `apps/web/src/features/shadowing/`.

**Rules for every task**: no new npm package; UI text is Vietnamese; recorded audio is never sent
over the network; do not read or edit any `.env*` file.

## Phase 1: Setup

- [x] T001 Before any code (fast change `20261225-121500-unlimited-worker-daily-cap`, which edits files this feature also edits, is merged as `859de0c`): create branch `008-shadowing-practice` from `main` with `specs/008-shadowing-practice/` and the `CLAUDE.md` pointer, and run `echo '{"feature_directory":"specs/008-shadowing-practice"}' > .specify/feature.json`
- [ ] T002 Spike (needs a person with Chrome, Safari and Firefox): write a throwaway page outside the repo that records with `MediaRecorder` (5 s timeslice, 32 kbit/s, first supported of `audio/webm;codecs=opus`, `audio/mp4`), joins only the first 3 parts into a Blob and plays it; record per browser "plays / duration shown / can seek" under R2 in `specs/008-shadowing-practice/research.md`. **Stop and ask the owner if a cut-off recording does not play.**
- [ ] T003 [P] Spike (needs a person): on a YouTube video that shows an advertisement, log `getPlayerState()` and `getCurrentTime()` every 200 ms; write the result under R3 in `specs/008-shadowing-practice/research.md`. If an ad cannot be told apart from the lesson, state that limit in the edge cases of `specs/008-shadowing-practice/spec.md`. In the same spike, record with the window minimised and with another browser tab in front for 6 minutes: note whether `getCurrentTime()` and the 5 s recorder parts keep coming

## Phase 2: Foundational (contract, database, api)

Blocks both user stories.

- [x] T004 Edit `packages/contracts/openapi.yaml`: `LessonTab` enum `[quiz, dictation, shadowing]`; `POST /activity` `kind` enum `[dictation, flashcards, quiz, shadowing]`; `MySettings` gets required `shadowing: { type: object, additionalProperties: false, required: [maxMinutes], properties: { maxMinutes: { type: integer, minimum: 1 } } }`. Then run `npm run build -w @dictation/contracts`
- [x] T005 [P] Failing api tests: in `apps/api/test/integration/lesson-tabs.spec.ts` `{ tab: 'shadowing' }` gives 204 and comes back as `lastTab` (also with the quiz switched off); in `apps/api/test/integration/activity.spec.ts` `kind: 'shadowing'` gives 204 and adds the seconds; in `apps/api/test/integration/listening-quiz-migration.spec.ts` the expected `lesson_tab` values are `['quiz', 'dictation', 'shadowing']`
- [x] T006 [P] Failing api tests: in `apps/api/test/unit/config.spec.ts` `shadowing.maxMinutes` is 30 by default, follows `SHADOWING_MAX_MINUTES`, and refuses 0; in `apps/api/test/integration/my-settings.spec.ts` the three expected bodies also contain `shadowing: { maxMinutes: 30 }`
- [x] T007 Add `shadowing` to `enum LessonTab` in `apps/api/prisma/schema.prisma` and create `apps/api/prisma/migrations/20261226090000_lesson_tab_shadowing/migration.sql` with `ALTER TYPE "lesson_tab" ADD VALUE 'shadowing';`. Apply it to the local database. **If Prisma offers to reset the database, refuse and ask the owner.** Production run needs human approval
- [x] T008 [P] In `apps/api/src/quiz/quiz.controller.ts` add `'shadowing'` to `TAB_SCHEMA`; in `apps/api/src/streak/streak.controller.ts` add `'shadowing'` to `ACTIVITY_SCHEMA` and to the type comment
- [x] T009 In `apps/api/src/common/config/config.ts` add `shadowing: { maxMinutes: number }` read with `int('SHADOWING_MAX_MINUTES', 30)`; in `apps/api/src/settings/settings.service.ts` add `shadowing: { maxMinutes }` to `MySettingsDto` and `toDto`; document the variable in `apps/api/README.md`
- [x] T010 [P] Add `shadowing: { maxMinutes: 30 }` to every `MySettings` mock: `apps/web/src/app/activity/useActiveTime.test.tsx`, `apps/web/src/app/layout/AppLayout.test.tsx`, `apps/web/src/features/settings/LanguagePage.test.tsx`, `apps/web/src/features/settings/ProfilePage.test.tsx`, `apps/web/tests/e2e/signup-admin.spec.ts`; run `npm run typecheck` and fix any other mock it reports
- [ ] T011 [P] Ask the owner to add `SHADOWING_MAX_MINUTES=30` to `apps/api/.env.example` by hand (the assistant is blocked from this file)

**Checkpoint**: api tests pass.

## Phase 3: User Story 1 - Shadow a lesson and keep the recording (P1) 🎯 MVP

**Goal**: record while the lesson plays, keep it on the device, play it, delete it, record again.

**Independent test**: on a lesson with no dictation progress, record 2 minutes, pause once, stop,
play back, record again.

### Device store

- [x] T012 [US1] Create `S/recordingStore.ts`: types `RecordingKey { userId, videoId, recordingId }`, `Mark { recordedMs, videoS, rate }`, `RecordingMeta` (fields of data-model.md) and interface `RecordingStore { find(userId, videoId): Promise<RecordingMeta[]>; create(meta); addPart(key, seq, blob, patch: { endS, recordedMs, marks }); finish(key); parts(key): Promise<Blob[]>; remove(key) }`; create an in-memory implementation in `apps/web/src/test/memoryRecordingStore.ts` with an option to throw `QuotaExceededError`
- [x] T013 [US1] Failing tests in `S/recordingRules.test.ts` for `recoverRecording(store, userId, videoId)` (a `recording` entry with parts becomes `done`; without parts it is removed; the newest `done` one is returned and older ones are removed) and `savePart(...)` (after the first saved part of a new take all other takes of that account and lesson are removed; on `QuotaExceededError` the take is finished, saved parts stay, result `'full'`; another account's takes are never read or removed)
- [x] T014 [US1] Implement `S/recordingRules.ts` so T013 passes
- [x] T015 [US1] Implement `createIndexedDbStore()` in `S/indexedDbStore.ts`: database `dictation-shadowing` version 1, stores `recordings` (key `[userId, videoId, recordingId]`) and `parts` (key `[userId, videoId, recordingId, seq]`); `addPart` writes the part and updates the meta in one transaction; `remove` deletes both. Covered by the e2e test T030
- [x] T016 [P] [US1] Failing test then code: `accountIdOf(token: string | null): string | null` in `apps/web/src/app/auth/accountId.ts` (+ `accountId.test.ts`), returning the `sub` claim of the JWT payload (base64url) and `null` for anything malformed. No signature check: it only names local records

### Recorder and playback

- [x] T017 [P] [US1] Failing tests in `S/playbackGate.test.ts` for `createPlaybackGate({ now, stallMs = 1500, onAdvance, onStall })` with `progress(positionS)`, `check()`, `reset()`: `onAdvance(position)` on the first increase and after a stall; `onStall()` once when no increase for `stallMs`, also when `progress` is not called at all (only `check`); no stall while the injected `isHidden()` is true, and the stall timer restarts when it becomes false
- [x] T018 [US1] Implement `S/playbackGate.ts` so T017 passes
- [x] T019 [P] [US1] Create a fake `MediaRecorder` and stream in `apps/web/src/test/fakeRecorder.ts`, then failing tests in `S/recorder.test.ts` for `createRecorder({ stream, onPart, now })` with `start()`, `pause()`, `resume()`, `stop(): Promise<void>`, `recordedMs()`, `mimeType`: 5000 ms timeslice, `audioBitsPerSecond: 32000`, type from `pickMimeType()` (`audio/webm;codecs=opus`, else `audio/mp4`, else `null` = unsupported), paused time not counted, `stop` delivers the last part and stops all tracks
- [x] T020 [US1] Implement `S/recorder.ts` so T019 passes

### Session and screen

- [x] T021 [US1] Failing tests in `S/useShadowingSession.test.tsx` (fake controller, fake recorder, memory store, fake timers) for the state table of data-model.md: start asks for the microphone, takes Web Lock `shadowing-recording` (`ifAvailable`), calls `controller.setGuard(true)` and `controller.playFull(startS, rate, { onProgress, onEnded })`; the recorder starts at the first advance; a stall pauses and the next advance resumes; a pause by the learner (button, or `playing` becoming false, or `active` becoming false) does not resume by itself; after such a pause, `playing` becoming true again (a click on the video) resumes the recorder at the next advance; a mark is added at each start and resume; after `onEnded` recording goes on 3 s then stops (the `playing = false` that comes with the end must not count as a pause: read `playing` from React state, not from `controller.subscribe`; no stall is declared after `onEnded`, so the whole 3 s are recorded); stops at `maxMinutes`; unmount saves; refused microphone leaves the old recording and does not call `playFull`; no `recoverRecording` while another tab holds the lock
- [x] T022 [US1] Implement `S/useShadowingSession.ts` so T021 passes; call `navigator.storage?.persist?.()` once at the first start; run `gate.check()` every 500 ms while a take is open and the video has not ended; pass `isHidden: () => document.visibilityState === 'hidden'` to the gate
- [x] T023 [US1] Failing tests in `S/ShadowingPanel.test.tsx` from the table in `contracts/ui.md`: buttons per state; start position `<input type="range">` 0..`durationS`, default 0, disabled while a take is open; speed enabled before and while paused only; transcript hidden by default, loaded with `lessonQuery` only when shown, using `expectedText`; headphones line always shown; "Ghi lại" and "Xóa" ask in `app/Modal`; saved recording shows length and from–to and an `<audio controls>` of the joined parts (object URL revoked on unmount); messages: "Không dùng được micro. Hãy cho phép micro trong trình duyệt rồi thử lại." / "Không tìm thấy micro." / "Trình duyệt này không ghi âm được." / "Đang có một bản ghi ở tab khác." / "Bộ nhớ trình duyệt đã đầy. Phần đã ghi vẫn được giữ." / "Đã đủ {n} phút. Bản ghi đã được lưu."; confirms: "Ghi lại? Bản ghi cũ của bài này sẽ bị thay." / "Xóa bản ghi này? Không khôi phục được."; recording state as icon plus text in an `aria-live` region
- [x] T024 [US1] Implement `S/ShadowingPanel.tsx` (props `lesson: Quiz['lesson']`, `active: boolean`) and `S/shadowing.module.css`: `usePlayer` with `DEFAULT_PLAYER_CONFIG` (source from `lesson.source`, `lesson.youtubeId`, `lesson.videoId`), `PlayerFrame` with `captionCover={null}` and `messagesBelow`, max minutes from `mySettingsQueryKey` (30 if unreadable). In the transcript, highlight the sentence at the current position and scroll it into view (TECHVIFY recommendation; skip if the owner declined)

### Tabs, naming, deletion

- [x] T025 [US1] Update tests in `apps/web/src/features/lesson/LessonTabs.test.tsx` and `LessonPage.test.tsx`: quiz on → "1 · Nghe hiểu", "2 · Nghe chép", "3 · Shadowing"; quiz state `off` on desktop → tabs "1 · Nghe chép", "2 · Shadowing" (this replaces the "no tablist when off" cases; the failed or slow quiz read keeps no tablist); `?tab=shadowing` and `lastTab: 'shadowing'` open the tab; the tab is saved; phone shows "Hãy dùng máy tính để luyện shadowing" and does not save the tab; phone with quiz `off` keeps the whole-page message; switching tabs keeps each panel and pauses a recording; dictation and quiz shortcuts do nothing on the shadowing tab; a lesson that can no longer be opened (quiz read and lesson read answer 404) shows no player and no recording
- [x] T026 [US1] Implement: `apps/web/src/features/lesson/LessonTabs.tsx` takes the list of visible tab ids, numbers labels by position, and keyboard moves stay inside that list (export the label list for `asTab`); `LessonPage.tsx` shows tabs whenever the quiz read answered (also `off`, without the quiz tab), maps a `quiz` choice to `dictation` when the quiz tab is absent, renders `ShadowingPanel` when its tab was opened, and on phones renders `DesktopOnly heading="h2"` with title "Hãy dùng máy tính để luyện shadowing" and `text={null}`. Keep the existing fallback for a failed or slow read. Run `apps/web/tests/e2e/dictation-without-quiz.spec.ts`
- [x] T027 [P] [US1] Deleting an own lesson removes its recording: failing test in `apps/web/src/features/videos/VideoListPage.test.tsx`, then in `VideoListPage.tsx` call `removeRecordings(store, accountId, videoId)` (add to `S/recordingRules.ts`) after a successful `delete` (not `cancel`); a store error must not block the delete
- [x] T028 [P] [US1] Rename "Luyện nghe" → "Luyện tập": `apps/web/src/app/layout/navItems.ts`, `apps/web/src/features/listening/ListeningLayout.tsx` (heading and `aria-label`), then the expectations in `AppLayout.test.tsx`, `AdminButton.test.tsx`, `ListeningLayout.test.tsx`, `LoginPage.test.tsx`, `SignupPage.test.tsx`, `VideoListPage.test.tsx`, `LessonPage.test.tsx`, `admin/RequireAdmin.test.tsx`, `lesson-editor/ReportsPage.test.tsx`, `tests/e2e/signup-admin.spec.ts`, `tests/e2e/master-library.spec.ts`. Do not change "Luyện nghe chép" in `DesktopOnly.tsx`. Check with `grep -rn "Luyện nghe" apps/web` (only comments and that sentence may remain)

### End to end

- [x] T029 [US1] In `apps/web/tests/e2e/support.ts` give `FakeBackend` an opt-in option that answers `GET /videos/{VIDEO_ID}/quiz` with a complete quiz read with `state: 'off'` (without it the fake answers 404 and the page has no tabs, so Shadowing cannot be reached; keep that default so other specs do not change), and with the same option answer `PUT .../tab` with 204 and `GET /me/settings` with `shadowing.maxMinutes`; record every request body so a test can assert that no audio is sent
- [x] T030 [US1] Create `apps/web/tests/e2e/shadowing.spec.ts` (Chromium with `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream`, permission `microphone`): record, pause, resume, stop, play; reload keeps it; close the page while recording and reopen → playable; record again replaces after confirm; delete; limit with `maxMinutes: 1`; no request carries audio; refused permission shows the message and the video does not play

**Checkpoint**: User Story 1 works alone. This is the MVP.

## Phase 4: User Story 2 - Shadowing time counts for the streak (P2)

**Goal**: recorded (not paused) time is active study time, without any interaction and also without
window focus.

**Independent test**: record a known time without touching the page and check the day's minutes.

- [x] T031 [P] [US2] Failing tests in `S/recordingActivity.test.ts` for `createRecordingActivity({ api, now })` with `running()` (start, resume and every part), `paused()`, `close()`: seconds between `running` calls are sent as `kind: 'shadowing'` in calls of at most 120 s; paused time is not sent; no dependence on focus or visibility; a failed call is kept for the next flush; `running` writes `localStorage['dictation.shadowingRecordingAt']`, `paused` and `close` remove it
- [x] T032 [P] [US2] Failing tests in `apps/web/src/app/activity/activity-counter.test.ts` and `useActiveTime.test.tsx`: `ActivityCounter.drop()` forgets the last interaction without counting it; while the heartbeat is younger than 10 s, `useActiveTime` counts nothing and drops
- [x] T033 [US2] Implement `drop()` in `apps/web/src/app/activity/activity-counter.ts`; heartbeat and `recordingElsewhere()` in `apps/web/src/app/activity/recordingHeartbeat.ts`; `useActiveTime.ts` uses `drop()` on interaction while it is true. (Changed while implementing: `ActivityKind` gets no `shadowing`, the recorder posts that kind itself)
- [x] T034 [US2] Implement `S/recordingActivity.ts` with `ActivityCounter` (flush every `activity.flushS`, `flushNow` on `pagehide` and `close`, invalidate `streakQueryKey`), and call it from `S/useShadowingSession.ts`; add the case "20 s recorded then paused 60 s sends 20 s" to `S/useShadowingSession.test.tsx`

**Checkpoint**: both stories work.

## Phase 5: Polish

- [x] T035 Run `npm run lint`, `npm run typecheck`, `npm test` for `apps/web`, `apps/api`, `packages/contracts`, and `npm run e2e` in `apps/web` (use an own port in a git worktree); report every failure with its output
- [ ] T036 Run the manual checks of `specs/008-shadowing-practice/quickstart.md` (needs a person; checks 2 and 3 in Chrome, Safari and Firefox) and write the results into that file
- [ ] T037 [P] Ask the owner to update the PRD scope list (shadowing practice is in, scoring is out) in `PRD – YouTube Dictation App.md`; human code review before merge
- [x] T038 [P] Write back to the owning specs, each with a dated note pointing to 008: `specs/007-listening-comprehension/spec.md` FR-031 and FR-032 (third tab; tabs also with the quiz off) and `specs/001-youtube-dictation-system/spec.md` FR-071 (recorded shadowing time is active time)

**Changed while implementing**: the session logic is in `S/session.ts` with `S/session.test.ts`;
`useShadowingSession.ts` only binds it to React, so T021's cases are tested there. The "20 s recorded,
then paused" case of T034 is in `S/recordingActivity.test.ts`. T019 onwards was built before the T002
result, on the owner's request to see the tab.

## Dependencies & Execution Order

- Phase 1 → Phase 2 → US1 → US2 → Polish. T002 must pass before T019.
- US2 needs the session of US1 (T022).
- Inside US1: T012 → T013 → T014 → T015; T017 → T018; T019 → T020; T014, T018, T020 → T021 → T022 → T023 → T024 → T025 → T026. T027 needs T015. T030 needs T026 and T029.

## Parallel Opportunities

- Phase 2: T005 and T006; T008, T010, T011 after T004.
- US1: (T012–T015), T016, (T017–T018), (T019–T020) are separate files and can run together; T028 can run at any time after T001.
- US2: T031 and T032.

## Implementation Strategy

1. Setup and both spikes. Decide with the owner if a spike fails.
2. Foundational, then US1. Stop and try it in a real browser.
3. US2, then polish. Deploy the api before the web app (contracts/api-delta.md).
