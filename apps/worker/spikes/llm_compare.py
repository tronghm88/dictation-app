"""Spike T013 (spec 001) + T002 (spec 004): try one local model for translation and level estimate.

Not production code. Uses the worker's real translation path (`translate_sentences`, prompt
`translate-v2`) and a draft `level-v1` prompt. Loads whisper first so peak memory is measured
with both models in memory, as in a real job.

    uv run python spikes/llm_compare.py <hf-model-id> [runs]
"""

from __future__ import annotations

import json
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import mlx.core as mx

from worker.pipeline.translate import MlxLmClient, translate_sentences

# Spoken-English sentences written for this spike (not from any video). They include the
# cases that failed before: fillers, idioms, phrasal verbs, a split sentence, short replies.
SENTENCES = [
    "Well, that's not what I expected at all.",
    "So today we're going to talk about how mushrooms grow in your backyard.",
    "Some of them are delicious, but some of them can actually kill you.",
    "Stay curious, and I'll see you next time.",
    "It's kind of funny when you think about it.",
    "I was like, wait a second,",
    "how did that even get there?",
    "You might want to mow the grass before it rains.",
    "Honestly, I had no idea what I was doing back then.",
    "Let's break it down step by step.",
    "If you've ever wondered why the sky turns red at sunset, this video is for you.",
    "Yeah.",
    "Okay, so here's the thing.",
    "She ended up giving up on the whole project.",
    "We ran out of time, so we'll pick this up tomorrow.",
    "That's a piece of cake once you get the hang of it.",
    "The results were, to put it mildly, disappointing.",
    "Don't forget to turn off the lights when you leave.",
    "Scientists still don't fully understand how the brain stores memories.",
    "I'm not gonna lie, this part is pretty tricky.",
    "Make sure you check the label before you buy anything.",
    "It turns out the old bridge was never designed for heavy trucks.",
    "Right, let's move on.",
    "Thanks so much for watching, and don't forget to subscribe.",
]

# Two short transcripts for the level prompt: one easy, one harder (written for this spike).
LEVEL_TEXTS = {
    "easy": [
        "Hi, my name is Anna.",
        "I live in a small house with my family.",
        "Every morning I drink coffee and eat bread.",
        "Then I go to work by bus.",
        "I work in a shop in the city.",
        "After work I like to cook dinner.",
        "On Sundays we go to the park.",
        "My brother plays football there.",
        "I like reading books in the evening.",
        "What do you do on the weekend?",
    ],
    "hard": [
        "The committee's reluctance to endorse the proposal was hardly surprising.",
        "Critics argued that the policy would inadvertently exacerbate existing inequalities.",
        "Nevertheless, its proponents maintained that the long-term benefits outweighed the risks.",
        "What remains contentious is whether the data were interpreted in good faith.",
        "Several researchers have since called the methodology into question.",
        "Had the authors disclosed their funding sources, the backlash might have been muted.",
        "The debate has, in effect, become a proxy for broader anxieties about accountability.",
        "It is far from clear that a compromise can be brokered before the deadline.",
    ],
}

LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"]


def level_prompt(sentences: list[str], metrics: dict[str, float]) -> str:
    return (
        "You are an English teacher. Estimate the CEFR level (A1, A2, B1, B2, C1 or C2) a "
        "learner needs to understand this listening transcript. Judge vocabulary difficulty, "
        "grammar and idioms; use the measured numbers too.\n"
        'Answer with JSON only: {"level": "B1", "confidence": "low|medium|high", '
        '"reasons": ["2 or 3 short reasons in Vietnamese"], '
        '"hardWords": ["up to 10 hard words or phrases copied exactly from the transcript"]}\n\n'
        f"Measured: {json.dumps(metrics)}\n\nTranscript:\n" + "\n".join(sentences) + "\n"
    )


def parse_level(raw: str, text: str) -> dict | None:
    m = re.search(r"\{.*\}", raw, re.S)
    if not m:
        return None
    try:
        d = json.loads(m.group(0))
    except json.JSONDecodeError:
        return None
    if d.get("level") not in LEVELS:
        return None
    words = [w for w in d.get("hardWords", []) if isinstance(w, str)]
    d["hardWordsNotInText"] = [w for w in words if w.lower() not in text.lower()]
    return d


def load_whisper() -> float:
    """Run whisper once on 3 s of silence so its weights are in memory; return seconds."""
    import mlx_whisper

    with tempfile.TemporaryDirectory() as tmp:
        wav = Path(tmp) / "silence.wav"
        subprocess.run(
            [
                "ffmpeg",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "anullsrc=r=16000:cl=mono",
                "-t",
                "3",
                str(wav),
            ],
            check=True,
        )
        t = time.time()
        mlx_whisper.transcribe(str(wav), path_or_hf_repo="mlx-community/whisper-large-v3-turbo")
        return time.time() - t


def main() -> None:
    model_id = sys.argv[1]
    runs = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    report: dict = {"model": model_id}

    report["whisperLoadS"] = round(load_whisper(), 1)
    llm = MlxLmClient(model_id, max_tokens=2048)

    t = time.time()
    llm.complete("Say OK.")
    report["llmLoadS"] = round(time.time() - t, 1)

    t = time.time()
    vi = translate_sentences(SENTENCES, llm, batch_size=10)
    report["translateS"] = round(time.time() - t, 1)
    report["translated"] = f"{sum(v is not None for v in vi)}/{len(SENTENCES)}"
    report["translations"] = [{"en": en, "vi": v} for en, v in zip(SENTENCES, vi, strict=False)]

    report["level"] = {}
    for name, sents in LEVEL_TEXTS.items():
        text = " ".join(sents)
        words = len(text.split())
        metrics = {
            "words": words,
            "meanWordsPerSentence": round(words / len(sents), 1),
            "wordsPerMinute": 150.0,
            "unclearShare": 0.0,
        }
        results = []
        for _ in range(runs):
            t = time.time()
            raw = llm.complete(level_prompt(sents, metrics))
            parsed = parse_level(raw, text)
            results.append(
                {
                    "s": round(time.time() - t, 1),
                    "valid": parsed is not None,
                    "level": parsed and parsed["level"],
                    "confidence": parsed and parsed.get("confidence"),
                    "reasons": parsed and parsed.get("reasons"),
                    "hardWordsNotInText": parsed and parsed["hardWordsNotInText"],
                }
            )
        report["level"][name] = results

    report["peakMemoryGB"] = round(mx.get_peak_memory() / 1e9, 2)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
