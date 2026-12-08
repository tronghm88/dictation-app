# Spike T012 — ASR + alignment (first run, partial)

Status: **partial**. First end-to-end run on a developer MacBook, not yet on the Mac mini M4.
T012 stays open until it is repeated on the target machine.

## Setup (2026-12-08)

- Machine: Apple Silicon MacBook (arm64), 16 GB RAM. Not the Mac mini M4 target.
- `asrModel`: `mlx-community/whisper-large-v3-turbo` (~1.6 GB), `language=en`.
- `alignModel`: `null` → whisperx default English wav2vec2
  (`wav2vec2_fairseq_base_ls960_asr_ls960`, ~360 MB, downloaded on first run).
- Video: `NdyldCQFD6I`, "How can you tell if a mushroom is poisonous?", 453 s, clear speech.

## Results

| Measure | Value |
|---|---|
| Download (yt-dlp + ffmpeg) | ~7 s |
| Transcribe (mlx-whisper) | ~33 s for 453 s audio |
| Align (whisperx) | ~22–32 s |
| Words / sentences | 1167–1170 words, 144 sentences, avg 8.1 words, max 15 words / 5.9 s |
| Text quality | very good on this video (names Zambia, Isaiah correct) |
| Peak RAM | not measured reliably: `/usr/bin/time` showed 1.2 GB RSS, which does not include Metal/unified GPU memory |

## Findings to act on

1. **Hallucinated last sentence.** Each run ended with a sentence that is not in the video
   (`"well,"`, then `"How are you doing?"`). whisperx also warned "original start time longer
   than audio duration" for tail segments (`"you"`, `"so"`). Needs a rule (for example drop
   trailing segments past the audio end or with very low alignment score).
2. **Low-confidence marking is frequent.** With `asr.lowConfidenceScore = 0.5`, 52 of 144
   sentences had at least one faded word (63 words). The threshold needs tuning.
3. **Cuts at the 15-word limit can fall after "the"/"a"** ("…one of the | biggest
   mushrooms…"). Consider not cutting right after an article or preposition.

## Changes after the first run (2026-12-08)

The numbers below come from the words of the processed video stored in the dev database
(read only), 1170 words, 144 sentences. No pipeline run, download or model load was needed:
the new rules were replayed on the stored words with plain code.

### Finding 1 — hallucinated tail: `pipeline/tail.py`, runs before segmentation

The stored tail was `"… See you next week."` then, after 7.9 s of outro, `"How are you
doing?"` (scores 0.248, 0.03, 0.026, 0.133, mean 0.109; "How" was stretched over 5.2 s).
whisperx's own warning ("original start time longer than audio duration") already means that
segment gets no words (`whisperx/alignment.py` skips it with `words: []`, and
`finalize_words` drops empty segments), so the visible hallucination was an aligned segment.

Rules, only at the end of the word list (the result is a prefix, word indexes do not change):

1. drop words that start at or after the audio duration (skipped when it is unknown);
2. drop trailing interpolated words after the last aligned word;
3. drop the last piece (same first-stage split as segmentation: sentence punctuation or a
   pause > `pauseS`) while the mean score of its aligned words is below
   `asr.tailMinMeanScore` (default **0.3**); the first piece is never dropped.

Why 0.3: per-sentence mean scores on this video — hallucinated tail 0.109, then the lowest
real sentences 0.537, 0.654, 0.661. 0.3 sits in the gap. A real last sentence with one bad
word ("week." scored 0.001) is kept because its mean is 0.69. Replay: drops exactly
`How are you doing?`, nothing else.

### Finding 2 — low-confidence threshold: default 0.5 → **0.3**

Word score percentiles (1170 words, 0 interpolated): p1 0.061, p2 0.312, p5 0.477,
p10 0.637, p25 0.762, p50 0.858.

| `lowConfidenceScore` | sentences with a faded word (of 143, tail dropped) | faded words |
|---|---|---|
| 0.2 | 13 | 14 |
| 0.25 | 14 | 15 |
| **0.3** | **18 (13 %)** | **19 (1.6 %)** |
| 0.35 | 23 | 26 |
| 0.4 | 30 | 35 |
| 0.5 (old) | 51 (36 %) | 62 |

0.3 is about the 2nd percentile: it keeps the clearly bad words and stops fading one sentence
in three. Note: many of the lowest scores are short function words (`a`, `the`, `to` at
0.000–0.012), so the score is an alignment score, not a recognition score. Interpolated
words are excluded from marking (unchanged; correct, their score 0 is a placeholder). This
video had no interpolated word, so that path is only covered by unit tests.

### Finding 3 — cut points: `segmentation.noCutAfter`

A long piece is no longer cut right after an article, determiner, possessive or preposition
(built-in English list, configurable), nor right before a token that cannot start a piece
(starts with an apostrophe like `'s`, or has no letter or digit). These are preferences: if
every cut is blocked, a blocked cut is still used. Replay on this video changed 4 cuts, e.g.
`"… one of the | biggest mushrooms …"` → `"… found what | might be one of the biggest
mushrooms in the world."`, `"… with a | circle-shaped …"` → `"… with a circle-shaped |
pattern …"`. Cuts between an adjective and its noun (`"list of possible | kinds"`) can still
happen; this would need a part-of-speech tagger and is left open.

## Still to do on the Mac mini M4

Repeat on the target machine with 2–3 different videos (accents, music, fast speech); measure
peak memory with Activity Monitor or `memory_pressure`; check word-timing quality by playing
sentences in the player (needs US2).
