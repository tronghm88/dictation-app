# SpecKit Prompts (from /speckit-spectask)

Source: pasted request + `PRD – YouTube Dictation App.md` (Draft v0.1, 2026-11-16).

## 1. Specification Prompt (`/speckit-specify`)

As a working adult learning English on my own, I want to paste a YouTube link and get a
sentence-by-sentence dictation lesson with word-level timing, a hint ladder, vocabulary, a
flashcard notebook, practice statistics, AI evaluation and a streak, so that I can practise
listening with real content on web and phone, without any manual preparation (as described in
`PRD – YouTube Dictation App.md`, phase A). Hints unlock by the number of replays, not by the
number of checks. A sentence passes only at 100% after normalisation.

## 2. Plan Prompt (`/speckit-plan`)

Scope: full-stack (web/PWA + backend API + home worker)
Figma: — (approved prototype: `Dictation Prototype – Thang gợi ý tăng dần.html`, PRD §4.4
"Dictation Prototype v6.2")
Notes:
- Monorepo: one git repo. Each service (api, worker, web) is its own deployable and is deployed
  independently. Shared libraries only where needed (for example, API contracts/types and
  grading/normalisation logic used by more than one service).
- Grading runs on the client. The server only stores results.
- The ingest API is the only path from the worker to the data. The worker is never reachable
  from the Internet.
