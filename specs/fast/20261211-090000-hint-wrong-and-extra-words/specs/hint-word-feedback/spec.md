# Spec Delta: hint-word-feedback

## ADDED Requirements

### Requirement: Extra typed words are shown where they were typed
At hint level 1 or higher, every typed word that is not used by a slot (not correct, any-position,
near-miss or wrong in a slot) SHALL be shown between the slots at the place where it was typed:
the learner's own word, in red and struck through, without a placeholder. It SHALL NOT take a
slot, SHALL NOT be revealable and SHALL NOT change `isExactMatch`, accuracy or the score.

#### Scenario: Extra word in the middle of a sentence
- **WHEN** the sentence is "She has been working at this company for almost ten years." and the learner types "she has been working at this big company for almost ten years" at level 1
- **THEN** every slot is filled in and "big" is shown struck through in red between "this" and "company"

#### Scenario: Repeated word
- **WHEN** the sentence is "He told me that he would call me back later." and the learner types "he told me that that he would call me back later"
- **THEN** one "that" is shown struck through in red after the slot "that"

#### Scenario: Extra word before the first word
- **WHEN** the sentence is "I went to school." and the learner types "so i went to school"
- **THEN** "so" is shown struck through in red before the slot "I"

## MODIFIED Requirements

### Requirement: Typed words that replace an expected word are shown in its slot
At level 1 or higher, only words in the right order fill their slots; a typed word that takes the
place of an expected word, and is not a near-miss (or, from level 2, the same word somewhere else
in the sentence), SHALL be shown in that word's slot as the learner's own word, in red and struck
through, with the placeholder of the expected word under it. Slots after the last typed word
SHALL stay "not yet" and SHALL NOT be marked wrong. When one part of the answer has more typed
words than free slots, the typed words most similar to the expected words (by letters) SHALL take
the slots and the others SHALL be extra words; when it has fewer, after the last correct word the
typed words SHALL fill the next free slots in order. A word of several tokens (e.g. "well-known")
SHALL keep its placeholder; the typed words of it are shown as extra words.
Replaces: "**Given** level 1 is unlocked, **When** the learner types "professor whit" and presses Enter, **Then** only "Professor" is filled in; later slots show "not yet" and are not marked wrong. [H-05]" (specs/001-youtube-dictation-system/spec.md, US3 acceptance scenario 3)

#### Scenario: Unfinished answer
- **WHEN** the sentence is "Professor Whitmore had promised …" and the learner types "professor whit" at level 1
- **THEN** "Professor" is filled in, "whit" is shown struck through in red in the slot of "Whitmore" with its placeholder under it, and all later slots show "not yet" and are not marked wrong

#### Scenario: Wrong word in the middle of a sentence
- **WHEN** the sentence is "The weather in Hanoi is usually very hot during the summer months." and the learner types "… is usually really hot …"
- **THEN** the slot of "very" shows "really" struck through in red over its placeholder, and the other slots are filled in

#### Scenario: Wrong and extra word in the same place
- **WHEN** the sentence is "I like cats." and the learner types "i like big dogs"
- **THEN** "big" is shown as an extra word and "dogs" is shown in the slot of "cats"

#### Scenario: A typed word is not matched with an equal word far ahead
- **WHEN** the sentence is "Hi, I'm Doug. I'm 20 and I live in Zambia." and the learner types "hi i am doug"
- **THEN** "Hi" and "Doug" are filled in, "i" is shown wrong in the slot of "I'm", "am" is an extra word, and "I" of "and I live" stays "not yet"

#### Scenario: A wrong word can still be revealed
- **WHEN** a slot shows a wrong word and the learner clicks it
- **THEN** the expected word is shown in blue, as for an empty slot (H-08)
