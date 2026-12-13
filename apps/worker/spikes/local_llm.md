# Spike T013 — Local LLM for translation and vocabulary (partial)

Status: **partial**. See the vocabulary comparison at the end. T013 needs the Mac mini RAM check
and more than one video before the model choice is final.

## Setup (2026-12-08)

- Machine: Apple Silicon MacBook (arm64), 16 GB RAM, loaded next to whisper-large-v3-turbo.
- `llmModel`: `mlx-community/Qwen2.5-7B-Instruct-4bit` (~4.3 GB), `llmMaxTokens` 2048,
  batches of 10 sentences, mlx-lm default sampling.

## Results on one 453 s video (144 sentences)

| Run | Prompt | Translated | Time for translation | Problem |
|---|---|---|---|---|
| 1 | `translate-v1` | 142 | ~3 min | **translations shifted by one sentence** in a batch (62–69) |
| 2 | `translate-v2` (echo + single retry) | 143 | ~7.5 min | many whole batches retried (see below) |
| 3 | v2 + split-array recovery + CJK check | 143 | ~5.5 min | none of the above; quality issues only |

## Problems seen and how the code handles them

1. **Merge and shift.** When segmentation split one sentence in two, the model translated
   both parts together and moved every later translation one sentence down. Fix: the model
   copies each English item as `en`; code compares the words with the source and drops any
   mismatch; dropped sentences are retried one by one (a single sentence cannot shift).
2. **Broken JSON.** The model closed the array in the middle (`}], [{`). Fix: objects are
   recovered one by one; each is still validated.
3. **Language switch.** Some translations contained Chinese, e.g.
   `"Bạn biết cách分辨如何判断蘑菇是否有毒吗？"`. Fix: text with Chinese, Japanese or Korean
   characters is dropped and retried.

## Quality notes (Qwen2.5-7B-Instruct-4bit)

Fair, readable, but with errors a learner may notice: "Well," → "Tuyệt vời,"; "funny" left
in English; "Stay curious" → "Trở nên tò mò"; filler words translated literally. Batches
30–39 and 120–129 still needed most sentences retried one by one (slower).

## Still to do

Compare 1–2 other 7–8B 4-bit models on the same video and 20 sample sentences (quality,
speed, JSON validity, retry rate), measure peak memory on the Mac mini, then set `llmModel`
in the worker README and close T013.


## Vocabulary step and model comparison (2026-12-10, US4)

Same 453 s video, 143 sentences, MacBook 16 GB. Vocabulary step only (`vocab-v2` prompt, one
lemma per video, level B1), four models. Judged by reading the items; no scoring table, one
video only. Times include model load (and download the first time), so speed is **not**
comparable between models.

| Model | Items | Peak RAM | Selection | Vietnamese meanings |
|---|---|---|---|---|
| Qwen2.5-7B-Instruct-4bit | 29 | 4.8 GB | mostly single words; some junk phrases | many spelling errors with diacritics ("mìt", "ngảm sáng", "thíc biết") |
| Llama-3.1-8B-Instruct-4bit | 51 | 5.1 GB | worst: many junk phrases ("could eat it", "like this") | correct spelling, often too short or wrong |
| gemma-2-9b-it-4bit | 36 | 6.0 GB | fair; greetings as phrases ("Hi, Doug.") | better, few spelling errors |
| gemma-3-12b-it-4bit | 36 | 8.0 GB | best ("mow the grass", "pause", "backyard") | better; some meaning errors ("fairy rings" = "vòng cổ của nấm") |

Findings:

1. The first vocabulary run (Qwen, `vocab-v1`) gave 59 items, half of them the topic words
   "mushroom" and "poisonous" repeated in many sentences. Fix in code: a lemma is given once
   per video and leaves the candidates of later batches.
2. A prompt asking for phrases made Qwen invent junk phrases. Fix in code (`phrase_ok`): at
   most 4 words, no punctuation or proper noun, no function word at the start (idioms
   excepted) or at the end (phrasal verbs excepted).
3. CEFR from Zipf frequency was tried and rejected: it labels easy concrete words wrongly
   ("mushroom" C1, "pizza" B2). A word now has no CEFR label; a phrase keeps the model's label
   (still doubtful: "mow the grass" A2).
4. Full run with gemma-3-12b on the same video (translation + vocabulary): 143/143 sentences
   translated (Qwen: 142), natural Vietnamese, no spelling errors seen in the sample read, 32
   vocabulary items after the guard. Time 1183 s (Qwen 680 s), about 74% slower.

`llmModel` on the dev MacBook is now `mlx-community/gemma-3-12b-it-4bit`.

## Still to do (T013 stays open)

- Check the RAM of the Mac mini and the peak with the ASR model loaded in the same run
  (8 GB measured for the vocabulary step alone). If it is too tight, use gemma-2-9b.
- Read more than one video; the vocabulary Vietnamese meanings still have some errors.
- Tune `LEVEL_MAX_ZIPF` thresholds on real lessons.


## Gemma 4 12B on the new 16 GB MacBook (2026-12-13)

Model `mlx-community/gemma-4-12B-it-4bit` (6.8 GB on disk), mlx-lm 0.32.2, whisper
large-v3-turbo loaded in the same process. Script: `spikes/llm_compare.py` (24 spoken-English
sentences written for the spike, including the earlier failure cases, plus two short texts
for the level prompt). gemma-3-12b was not run again on this machine (it is not installed);
the comparison is with the notes above.

| Run | Thinking mode | Translated | Translation time | Level answers valid | Peak memory |
|---|---|---|---|---|---|
| 1 | on (mlx-lm default) | 19/24 | 692 s | 0/6 | 8.9 GB |
| 2 | off (`enable_thinking=False`) | 24/24 | 86 s | 6/6, same level on every repeat | 8.9 GB |

Quality (run 2, read by hand): natural Vietnamese, no spelling errors seen, the old failure
cases are right ("Well," → "Chà,", "Stay curious" → "Hãy luôn tò mò nhé", "funny" →
"buồn cười", idioms such as "a piece of cake" → "dễ như ăn bánh"). Minor: "Yeah." → "Ừa."
(colloquial), "pretty tricky" → "khá lắt léo".

Decision: `llmModel` = `mlx-community/gemma-4-12B-it-4bit` (MOVE-TO-NEW-MACHINE.md updated).
The worker passes `enable_thinking=False` to the chat template (`MlxLmClient`). T013 still
needs one run on a real video through the whole pipeline (translation + vocabulary) on the
worker machine before it is closed.
