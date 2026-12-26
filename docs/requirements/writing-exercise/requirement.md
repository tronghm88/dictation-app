# Feature requirement: Writing exercise

- **Status**: Approved by the owner on 2026-12-26, including the rules marked [Proposed] and the two
  project rule changes in section 9 (the rules file itself is not updated yet)
- **Date**: 2026-12-26
- **Kind**: product requirement (what and why). Technical design is out of this document.
- **Goes with**: `scoring-guide.md` (questions, marks, feedback), `test-set.md`, `test-expected.md`

Rules are marked **[Decided]** (the owner chose it) or **[Proposed]** (a suggestion the owner can
change). The PRD does not describe this exercise; this document adds it.

## 1. Goal

After listening to a lesson, learners use its ideas and words in their own writing, get useful
feedback within the same study session, and correct their own text.

The core is **write → get feedback → rewrite**. The score supports this; it is not the goal.
[Proposed]

## 2. The exercise

- **W1** Writing is a new, optional exercise of a lesson, after the existing ones. It never blocks
  another exercise. [Decided]
- **W2** There are two kinds, short response and essay. The lesson level decides what is offered and
  suggested; the learner chooses (table in `scoring-guide.md`, section 1). Both are in the first
  version. [Decided]
- **W3** The app suggests the learner's last choice next time, when the lesson offers it. A learner
  can do both kinds on one lesson. [Decided]
- **W4** Short responses work on a phone and a computer. Essays need a computer. [Proposed]

## 3. The question

- **W5** AI makes one question of each offered kind for each lesson. All learners of a library lesson
  get the same question. [Proposed]
- **W6** Lessons that already exist get questions too, without any action by the learner. Until then
  the exercise says the question is being prepared. [Proposed]
- **W7** Learners can report a bad question. For library lessons, moderators and administrators can
  edit or replace it, as for quiz questions. [Proposed]

## 4. Writing

- **W8** The learner sees the question, the word target and a word count. The draft is saved
  automatically and is still there after closing the page. [Proposed]
- **W9** The transcript is not shown on the writing page, because it holds the dictation answers. The
  learner can play the lesson again. [Proposed]
- **W10** The app does not try to detect texts written by an AI. Such checks are often wrong, and this
  is the learner's own practice. [Proposed]

## 5. Review and rewrite

- **W11** An online AI reviews the text. [Decided] The result should normally be shown in under one
  minute. [Proposed, to be measured]
- **W12** Marks and feedback follow `scoring-guide.md`. A text that cannot be scored gets a reason and
  a next step, never 0. [Proposed]
- **W13** The learner sees their own text with every mistake marked and corrected, plus suggestions
  for more natural wording. They can rewrite and send it again, see the first and latest score, and
  open every earlier review. They can switch on "hide answers" to fix the mistakes themselves.
  **Changed by the owner on 2026-12-26** (before: hints first, corrections only after a rewrite).
  [Decided]
- **W14** (see also `../ai-cost-control.md`, 2026-12-26: a limit of 20 AI calls a day, failed ones
  included, and an administrator can change the limit of one account) Each learner has 4 reviews a day; a rewrite uses one. The number can be changed in the
  settings. When they are used up, the learner can still write and save a draft. [Proposed]
- **W15** If the review fails, the text is kept, the learner can try again, and no review is used up.
  [Proposed]
- **W16** The learner can mark a comment as wrong. Readers see only the comment and the sentence it quotes, so the owner can
  improve the guides. The system keeps the report linked to the account, and readers never see who
  sent it (owner, 2026-12-26). The learner is told this before sending. [Proposed]

## 6. Privacy

- **W17** Before the first review, the learner reads a short notice and agrees: which text is sent, to
  which company, why, and "do not write private information about yourself or others". Without
  agreement they can still write, but get no review. They can withdraw later in the settings.
  [Proposed]
- **W18** Only these are sent: the question, the learner's text, the lesson level, a short list of the
  lesson's main ideas and, for a rewrite, the comments of the earlier reviews of that text. Never
  name, email, account number, audio or the full transcript. **Changed by the owner on 2026-12-26**.
  [Decided]
- **W19** Before release, the owner confirms in the provider's terms that the texts are not used to
  train AI models and how long they are kept. **Not checked yet.** [Proposed]
- **W20** Only the learner sees their texts, scores and feedback. They can delete a text at any time.
  Administrators see only counts and costs, in total and, since 2026-12-26, for each account
  (`../ai-cost-control.md`). [Proposed]

## 7. Study day and home page

- **W21** Writing time counts as active minutes. A submitted text does not count a day by itself and
  is not needed to finish a lesson. [Proposed]
- **W22** The home page may suggest writing as "one more exercise" when the listening quiz and
  dictation of that lesson are done. On a phone, only a short response is suggested. [Proposed]
- **W23** The learner can see earlier texts and scores of a lesson. Statistics and AI reports do not
  include writing in this version. [Proposed]

## 8. Acceptance criteria

1. On an A2 lesson, only the short response is offered. On a B2 lesson, both are offered and the essay
   is already selected for a learner who has not chosen before.
2. A learner closes the page in the middle of a text and finds it again later.
3. A learner who did not agree to the notice cannot send a text for review; nothing leaves the app.
4. A text that is mostly copied from the lesson is not scored and the learner is told why.
5. Every comment shown quotes words that are in the learner's text.
6. After feedback, every mistake is marked on the learner's text with its correction; with "hide
   answers" on, the corrections are hidden until opened.
7. A failed review does not use up a daily review.
8. After 4 reviews in a day, the next one is refused with the time when it is possible again.
9. No administrator or moderator page shows a learner's text, except a sentence the learner chose to
   send with W16.
10. Both scoring guides pass section 9 of `scoring-guide.md`.

## 9. Changes to the project rules that this feature needs

The current project rules do not allow this feature. The owner approved these changes on 2026-12-26.
The rules file (`.specify/memory/constitution.md`) must be updated before the feature is built:

1. **What an online AI may receive** (Principle I): for the writing exercise, also the learner's own
   text, after the learner agreed, with the question, the lesson level and a short list of the
   lesson's main ideas. Account data, audio and full transcripts stay forbidden.
2. **Who creates numbers** (Principle II): for writing only, AI may choose the level of each
   criterion, with a quote as proof. Code checks the quotes and works out the score.

The sign-up data note must also be updated, because today it does not mention learners' texts.

## 10. Before release

- **Test again with only the main ideas.** In the first test the scorer could read the whole lesson.
  In the real app it gets only the list of main ideas (W18), so "uses ideas from the lesson" may be
  marked less well.
- Test the questions that AI makes. The questions in the test set were written by hand for the test.
- Compare with a person: at least 20 real answers scored by someone who can judge English writing.
  **Deferred by the owner on 2026-12-26**: not in this version; only code and AI checks.
- Record the AI use and cost of each review from the first day, for later pricing decisions.

## 11. Not in this version

A complete rewrite by AI, chat about the text, sharing texts with others, a teacher role, a timer or
exam mode, saving new words from feedback, official IELTS scores.

## 12. How we know it works [Proposed]

- Share of learners who finish a lesson and also submit a text.
- Share of reviewed texts that are rewritten. This is the most important number.
- Average change between the first and the latest score of the same text. This shows that rewriting
  works, not that the learner's English has improved.
- Share of comments marked as wrong.

## 13. Options considered

| Topic | Options | Chosen |
|---|---|---|
| Kind of writing | Short response / essay / both | Both, suggested by level |
| Who decides | Level only / learner only / level suggests | Level suggests, learner chooses |
| Where the review runs | Online AI / the owner's machine | Online AI: quick feedback, and it works while the machine is off |

**Evidence.** From search summaries, not full papers. Automatic feedback had a medium positive effect
on writing in a review of 20 studies (<https://pmc.ncbi.nlm.nih.gov/articles/PMC10351274/>). Feedback
helps learners rewrite more correctly
(<https://journals.sagepub.com/doi/full/10.1177/13621688221127643>). AI and human scores agree only
partly (<https://www.arxiv.org/pdf/2512.14561>). Word targets, the daily limit and the time target are
design choices, not proven values.
