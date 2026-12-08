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

## Still to do on the Mac mini M4

Repeat on the target machine with 2–3 different videos (accents, music, fast speech); measure
peak memory with Activity Monitor or `memory_pressure`; check word-timing quality by playing
sentences in the player (needs US2).
