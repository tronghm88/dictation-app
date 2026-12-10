# Research: custom controls on top of the YouTube player

Question from the product owner: can we put the sentence time bar (range selector) and the play
controls **on** the video, like a custom player, instead of under it?

Research only. No app code was changed. Sources were read on 2026-12-10. Policy pages change, so
check them again before a release.

## Current state (from the repo)

- `apps/web/src/player/youtube.ts` creates the player with `controls: 0, disablekb: 1, fs: 0,
  rel: 0, iv_load_policy: 3, cc_load_policy: 0, playsinline: 1`. Playback starts from app code
  (`playVideo`/`seekTo` through `player-controller.ts`).
- `LessonPage.tsx` / `lesson.module.css`: `.playerWrap` (16:9, max 720px wide) holds the iframe and
  two absolute layers with `pointer-events: none`: `.captionCover` (bottom 24%, shown while a
  sentence is open) and `.videoHidden` (the whole player, when the learner hides the video).
- `TimeBar.tsx` (two slider handles, keyboard support) and the play buttons are rendered under the
  player, in `Practice.tsx`.

## 1. Facts (with sources)

**F1. Overlays on the player are not allowed (Required Minimum Functionality, RMF).**
"You must not display overlays, frames, or other visual elements in front of any part of a YouTube
embedded player, including player controls. Similarly, you must not use overlays, frames or other
visual elements to obscure any part of an embedded player, including player controls."
The section has no exceptions.
Source: https://developers.google.com/youtube/terms/required-minimum-functionality ("Overlays and frames")

**F2. The policy guide gives an exception that does not match F1.** Under "Modify, add to or block the
standard playback function of the YouTube video player": "Overlays for the purposes of obtaining
user consent or playback controls (e.g. mute, full screen, play, pause, etc.) are acceptable so long
as they do not conflict with the YouTube player UI elements."
Source: https://developers.google.com/youtube/terms/developer-policies-guide

**F3. You must not remove standard features, and captions are named.** "Any service using the YouTube
API can't diminish or remove features that are part of a user's standard experience on YouTube, such
as captions, volume controls, etc." Same source as F2.

**F4. You must not change the player beyond the API.** "You must not make changes to the YouTube player
that are not explicitly described by the API" (RMF, "YouTube Player attributes"). The Developer
Policies III.I.6 also forbid you to "modify, build upon, or block any portion or functionality of a
YouTube player", and III.F.2(c) forbids you to "interfere with or obscure any attribution provided by
YouTube".
Source: https://developers.google.com/youtube/terms/developer-policies

**F5. The Developer Policies are part of the contract.** The API Services Terms of Service list them as
part of the Agreement (section 2.1) and require you to "comply with the Agreement at all times"
(section 3.1).
Source: https://developers.google.com/youtube/terms/api-services-terms-of-service

**F6. Minimum size.** "Embedded players must have a viewport that is at least 200px by 200px." YouTube
recommends 16:9 players be at least 480x270. Our player (max 720px wide, 16:9) meets this.
Sources: RMF (above); https://developers.google.com/youtube/player_parameters

**F7. Player parameters (documented effect)** — source: https://developers.google.com/youtube/player_parameters
- `controls=0`: "Player controls do not display in the player." This is an API parameter, so hiding
  YouTube's controls this way is allowed by F4.
- `disablekb=1`: the player does not respond to keyboard controls.
- `fs=0`: no fullscreen button in the player.
- `rel=0`: related videos cannot be turned off any more; with `rel=0` they come from the same channel.
- `iv_load_policy=3`: annotations are not shown by default.
- `cc_load_policy=1` forces captions on; the default follows the user's preference. (`0` is not a
  documented value; it acts as the default.)
- `modestbranding` and `showinfo` are deprecated. The channel avatar and title "will always display
  before playback begins, when playback is paused, and when playback ends". Branding depends on
  "player size, other API parameters (e.g. `controls`), and additional signals."

**F8. Views.** "A playback only counts toward a video's official view count if it is initiated via a
native play button in the player." Source: https://developers.google.com/youtube/iframe_api_reference

**F9. Mouseovers.** "You must not use mouseovers or touch events on a YouTube player to initiate any
action on the user's behalf, such as opening a window or subscribing to a channel." (RMF)

**Browser behaviour (general web platform, not Google docs):** the iframe is a separate document, so
clicks and key presses inside it do not reach our page's handlers, and an element with
`pointer-events: none` lets clicks pass through to the iframe
(https://developer.mozilla.org/en-US/docs/Web/CSS/pointer-events). In browser fullscreen, only the
element that called `requestFullscreen()` and its children are shown
(https://developer.mozilla.org/en-US/docs/Web/API/Element/requestFullscreen).

**UNCONFIRMED (no official doc found):**
- Exactly what YouTube still draws with `controls=0` (YouTube logo, "More videos" panel on pause,
  end screens, title bar on hover). F7 only confirms title/avatar on pause/start/end and related
  videos at the end.
- Whether a click on the iframe with `controls=0` pauses/plays the video.
- How Google enforces F1 vs F2 in practice, and whether the caption cover counts as "obscuring".

## 2. Technical options

| Option | How | Notes |
|---|---|---|
| (a) DOM overlay on the iframe | Absolute div inside `.playerWrap`, `z-index` above iframe; controls have `pointer-events: auto`, the rest `none` | Works technically. Focus and keys stay in our page while the overlay is focused; if the user clicks the video, focus goes into the iframe and our shortcuts stop until focus comes back. Fullscreen would need our own button calling `requestFullscreen()` on `.playerWrap` (`fs=0` already removes YouTube's). **Breaks F1** for the area it covers. |
| (b) Only playerVars | Already done (`controls=0`, `disablekb=1`, `fs=0`, ...) | Compliant (F4, F7). Cannot hide title/avatar on pause, related videos, or branding (F7). |
| (c) Hover-revealed bottom bar (like a custom player) | Option (a) shown on mouse hover/focus | Same policy problem as (a), only for less time. Hover shows our own UI, it does not act for the user, so F9 is not the issue. Also harder: hover is lost while the pointer is over the iframe. |
| (d) Control strip attached to the video edge | A bar directly under the iframe, same width, no gap, same dark style; looks like part of the player | Nothing in front of the player (F1 met). Reuses `TimeBar` and buttons. |

## 3. Assumptions

- A1. The learner uses a desktop browser with a mouse and keyboard (the app is desktop-only).
- A2. The owner's goal is a compact layout (less vertical space, controls close to the video), not
  fullscreen practice.
- A3. The app will be judged by the strict RMF text (F1) if YouTube reviews it, because RMF has no
  exception and F2 is guidance with an undefined "conflict".

## 4. Recommendations

**R1. Do not put the time bar or play controls on top of the video.** Use option (d): a control strip
attached to the bottom edge of the player (same width, joined corners, dark background), with the
time bar and play/replay buttons in it. Effort: **S** (move existing components, CSS only; update
layout tests).

- Pros: meets F1/F4; keeps the "custom player" look; no focus/fullscreen problems; reuses tested
  `TimeBar` keyboard support.
- Cons: still uses about 50-70 px under the video; not a true overlay.

**R2. If the owner still wants a true overlay (option a/c):** effort **M** (overlay layer, show/hide
logic, focus handling, own fullscreen, tests). Risk: it goes against the RMF "Overlays and frames"
text; the only support is the F2 guidance. Needs an explicit owner decision and, ideally, a legal or
YouTube API compliance review before release.

**R3. Existing caption cover and "video hidden" layer are a risk now.** Both are visual elements in
front of the player (F1), and the caption cover hides captions, which F3 names as a feature that must
not be removed. This is not a new risk from this change, but it should be recorded. Options to discuss
(not decided here):
- Keep captions off by default (`cc_load_policy` default + user preference) and drop the cover; risk:
  a user with captions on in their YouTube settings will see them.
- Removing the player from view (instead of covering it) is not a safe fix either: III.I.9 forbids a
  "background player" ("a player that is not displayed in the page ... the user is viewing"), so an
  audio-only mode is also a risk.

## 5. Open questions for the owner

1. Is option (d), a strip attached to the video edge, enough for the "compact" goal?
2. Do we accept the policy risk of a true overlay (R2)? Who signs off (legal / compliance)?
3. What do we do about the caption cover and the "video hidden" layer (R3)? They are core to
   dictation practice, so this needs a product decision.
4. Is fullscreen practice needed? If not, keep `fs=0` and skip fullscreen work.
5. Does it matter that our scripted playback (`playVideo`) does not count as YouTube views (F8)?
