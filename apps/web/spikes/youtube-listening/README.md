# Spike T034: YouTube in the listening mode

Throwaway page to check, on real devices, what the listening quiz relies on. It is not part of
the app and can be deleted when the results are in `specs/007-listening-comprehension/research.md`
(R6). It puts nothing in front of the player except, on request, the caption cover that the
dictation screen already has.

## Run it on a phone

1. Put the Mac and the phone on the same Wi-Fi (a trusted one).
2. On the Mac, from the repository root:

   ```sh
   node apps/web/spikes/youtube-listening/server.mjs
   ```

   It prints one or more addresses such as `http://192.168.1.20:8788`. If macOS asks whether
   `node` may accept connections, allow it for this check.
3. Open that address in Safari (iPhone) or Chrome (Android). Also open `http://localhost:8788` in
   a desktop browser.
4. Paste the YouTube id of a lesson video (the part after `v=`) and press "Load video". Use at
   least one video that shows an advertisement and one with captions.
5. Stop the server with Ctrl+C. It serves only this page.

## What to check

| # | Do | Note down |
|---|---|---|
| 1 | Reload, press "Play (inside tap)" first | Does the sound start? Which states are logged? |
| 2 | Reload, press "Play after 1 s" first | Does the sound start, or is it blocked? |
| 3 | "Go to 5 s before the end" and wait | Is `state ENDED` logged? Also with the screen locked or the tab in the background. |
| 4 | Tap the video while it plays, then tap again | Does it pause and play? Are `paused` and `playing` logged? |
| 5 | Reload, tap the video before any button | Does it start to play? |
| 6 | "Speed 0.75x", then "Speed 1x" | Does the speed change? |
| 7 | Turn captions on in your YouTube account or device, reload, play; then "Caption cover on/off" | Do captions show? Does the cover hide them, also on a small screen? |
| 8 | Play a video with an advertisement, at the start and in the middle | What does "position" show during the advertisement? Is a `JUMP` or an `ENDED` logged? |

Point 8 matters: the app treats a move of the position that playing cannot explain as a seek and
puts playback back. An advertisement that moves the reported position could make it skip or
repeat part of the lesson.

"Copy log" copies the log with the browser name (only over `localhost` or HTTPS; otherwise take a
screenshot).
