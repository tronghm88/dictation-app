# Spike T013 — Local LLM for translation (first run, partial)

Status: **partial**. One model tested on a developer MacBook. T013 needs 2–3 models on the
Mac mini M4 before the model choice is final.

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
