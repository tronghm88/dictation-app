"""T039: validation of local-LLM translation output (FR-013a, research R9, Principle II)."""

import json

from worker.pipeline.translate import build_prompt, parse_translations, translate_sentences


def test_valid_output_maps_idx_to_translation():
    raw = json.dumps([{"idx": 3, "vi": "Xin chào."}, {"idx": 4, "vi": "Bạn khỏe không?"}])
    assert parse_translations(raw, [3, 4]) == {3: "Xin chào.", 4: "Bạn khỏe không?"}


def test_json_inside_a_code_fence_or_with_text_around_is_accepted():
    raw = 'Here you go:\n```json\n[{"idx": 0, "vi": "Chào"}]\n```\n'
    assert parse_translations(raw, [0]) == {0: "Chào"}


def test_invalid_json_gives_null_for_every_sentence():
    assert parse_translations("[{idx: 0, vi: 'x'", [0, 1]) == {0: None, 1: None}
    assert parse_translations("", [0]) == {0: None}


def test_output_that_is_not_a_list_of_objects_gives_null():
    assert parse_translations(json.dumps({"idx": 0, "vi": "x"}), [0]) == {0: None}
    assert parse_translations(json.dumps(["x", 1, None]), [0]) == {0: None}


def test_idx_must_match_the_batch():
    # the model shifted the numbers by one: idx 1 is not in the batch, idx 0 is missing
    raw = json.dumps([{"idx": 1, "vi": "một"}, {"idx": 2, "vi": "hai"}])
    assert parse_translations(raw, [0, 1]) == {0: None, 1: "một"}


def test_idx_must_be_an_integer():
    raw = json.dumps([{"idx": "0", "vi": "không"}, {"idx": 1.0, "vi": "một"}, {"idx": True, "vi": "x"}])
    assert parse_translations(raw, [0, 1]) == {0: None, 1: None}


def test_empty_or_blank_translation_becomes_null():
    raw = json.dumps([{"idx": 0, "vi": ""}, {"idx": 1, "vi": "   "}, {"idx": 2, "vi": " Tốt "}])
    assert parse_translations(raw, [0, 1, 2]) == {0: None, 1: None, 2: "Tốt"}


def test_non_string_or_missing_translation_becomes_null():
    raw = json.dumps([{"idx": 0, "vi": 5}, {"idx": 1}, {"idx": 2, "vi": None}])
    assert parse_translations(raw, [0, 1, 2]) == {0: None, 1: None, 2: None}


def test_duplicate_idx_is_ambiguous_and_becomes_null():
    raw = json.dumps([{"idx": 0, "vi": "a"}, {"idx": 0, "vi": "b"}, {"idx": 1, "vi": "c"}])
    assert parse_translations(raw, [0, 1]) == {0: None, 1: "c"}


def test_too_long_translation_becomes_null():
    raw = json.dumps([{"idx": 0, "vi": "x" * 2001}])
    assert parse_translations(raw, [0]) == {0: None}


class FakeLlm:
    def __init__(self, fail_on_call: set[int] | None = None, drop_idx: set[int] | None = None) -> None:
        self.prompts: list[str] = []
        self.fail_on_call = fail_on_call or set()
        self.drop_idx = drop_idx or set()

    def complete(self, prompt: str) -> str:
        self.prompts.append(prompt)
        if len(self.prompts) - 1 in self.fail_on_call:
            raise RuntimeError("model crashed")
        start = prompt.index("[{")
        items = json.loads(prompt[start : prompt.rindex("}]") + 2])
        return json.dumps(
            [{"idx": it["idx"], "vi": f"VI {it['en']}"} for it in items if it["idx"] not in self.drop_idx]
        )


def test_sentences_are_sent_in_batches():
    llm = FakeLlm()
    sentences = [f"Sentence {i}." for i in range(25)]
    out = translate_sentences(sentences, llm, batch_size=10)
    assert len(llm.prompts) == 3
    assert out == [f"VI Sentence {i}." for i in range(25)]


def test_failed_batch_gives_null_and_other_batches_still_work():
    llm = FakeLlm(fail_on_call={1})
    out = translate_sentences([f"S{i}" for i in range(25)], llm, batch_size=10)
    assert out[:10] == [f"VI S{i}" for i in range(10)]
    assert out[10:20] == [None] * 10
    assert out[20:] == [f"VI S{i}" for i in range(20, 25)]


def test_missing_translations_are_never_invented():
    llm = FakeLlm(drop_idx={1, 3})
    out = translate_sentences(["a", "b", "c", "d"], llm, batch_size=10)
    assert out == ["VI a", None, "VI c", None]


def test_no_sentences_means_no_llm_call():
    llm = FakeLlm()
    assert translate_sentences([], llm, batch_size=10) == []
    assert llm.prompts == []


def test_prompt_contains_each_sentence_with_its_idx_as_json():
    prompt = build_prompt([(7, 'He said "hi".'), (8, "Bye.")])
    start = prompt.index("[{")
    items = json.loads(prompt[start : prompt.rindex("}]") + 2])
    assert items == [{"idx": 7, "en": 'He said "hi".'}, {"idx": 8, "en": "Bye."}]
    assert "vi" in prompt
