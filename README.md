# CadenceLock (Lite)

Task 01 for Script Wars 2026. It's a passphrase lock that also listens to *how* you type the phrase: the gaps between your keystrokes. Plain HTML, CSS and JavaScript, no libraries, no build step.

Live demo: LIVE_URL_GOES_HERE

![Unlocked after a matching rhythm](screenshots/02-unlocked.png)

| Enrolling | Denied | Mid-attempt |
| --- | --- | --- |
| ![Enrolling sample 2 of 3](screenshots/01-enrolling.png) | ![Denied at 32%](screenshots/03-denied.png) | ![Live bars while typing](screenshots/04-live-typing.png) |

## Using it

1. Type a phrase you can repeat (8 to 32 characters) and press Enter. Whatever you type first becomes the passphrase.
2. Type it twice more. The three samples are averaged and saved in `localStorage`.
3. From then on the page is in unlock mode. Type the phrase, press Enter, and you get Unlocked or Denied with a similarity percentage.

The two sliders on the right change how strict the check is. The bars compare the saved gap (dark) with the gap you typed (brown) for every character, and a column turns red when that gap is far off.

To try the denied path, type the phrase much slower or faster than you enrolled, or in a different pattern.

## How the score works

Only the time between keydown events is used (`getIntervals`, `script.js:61`). A phrase of 16 characters gives 15 gaps.

At enrollment each gap gets a mean and a spread (the average distance of the three samples from that mean). Then every gap of an attempt is scored on its own, in `hit()` (`script.js:83`):

```js
const wobble = Math.max(spread, expected * 0.2, 25);   // ms
const miss = Math.abs(actual - expected) / wobble;
return Math.max(0, 1 - miss / 4);
```

- `wobble` is how far off a normal repeat of this gap tends to be. With only three samples the measured spread is tiny, so there is a floor of 20% of the gap or 25 ms, whichever is bigger.
- A gap exactly on target scores 1. Every `wobble` of error takes off a quarter, so 4 wobbles off or more scores 0.
- The similarity percentage is the average of all gap scores times 100.
- It unlocks when `round(score) >= 100 - tolerance`. The slider only moves that line, it never changes the score.

**Relative speed mode** first rescales the whole attempt so its average gap matches the saved average, then scores as above. That way typing 25% slower than usual still unlocks, and only the shape of the rhythm counts. **Strict ms** skips the rescale.

## The two questions

### 1. Five letters, Backspace twice, then Shift for a capital

The keydown handler is `field.addEventListener('keydown', ...)` at `script.js:132`. `stamps` holds one `performance.now()` value per character that is actually in the field.

- Each printable key pushes one timestamp (`script.js:176`). `Shift`, arrows and other keys have `key.length > 1`, so they are skipped. That is why holding Shift for a capital adds one stamp for the letter and none for Shift.
- Backspace pops one stamp (`script.js:149`) in the same keydown, right before the browser deletes the character. 5 letters and 2 Backspaces leaves 3 stamps for 3 characters.
- The caret is snapped to the end first (`snapCaret`, `script.js:110`) so a click in the middle of the text can't make the stamps point at the wrong characters.
- Ctrl/Alt/Cmd+Backspace would delete a whole word, which can't be mapped back to stamps, so it clears the attempt instead (`script.js:141`).
- When the field becomes empty again, the attempt counts as clean again (`script.js:151`). Otherwise `corrected` stays true and enrollment rejects the sample.
- The `beforeinput` handler (`script.js:181`) only lets through a single typed character or a one-step Backspace. Undo, cut, forward delete and autocorrect are cancelled. As a last net, `inSync()` compares `stamps.length` with `field.value.length` on every `input` and on submit, and wipes the attempt if they ever differ.

I checked this with a real Chrome run: `abcde`, two Backspaces gives value `abc` and 3 stamps, then Shift+Z gives `abcZ` and 4 stamps.

### 2. Saved gap 200 ms, typed 300 ms

Say the enrollment samples were 190, 200 and 210 ms, so the spread is about 7 ms.

- `wobble = max(7, 200 * 0.2, 25) = 40`
- `miss = |300 - 200| / 40 = 2.5`
- `hit = 1 - 2.5 / 4 = 0.375`

So that one gap is worth 37.5% of its slot. If the other 14 gaps were perfect, the total would be (14 + 0.375) / 15 = **95.8%**. In Relative speed mode the same attempt gets 92.5%, because the one slow gap also nudges the average that everything is rescaled by. For comparison, 240 ms scores 0.75, 280 ms scores 0.5 and 360 ms scores 0 on that gap.

Dragging the tolerance slider does not change that 95.8%. It changes the pass line: at 30% (default) the line is 70%, at 10% it is 90%, at 60% it is 40%. The verdict on the last attempt updates as you drag.

## Decisions

- **Gap-by-gap score instead of one distance.** A single Euclidean or Mahalanobis distance is easy to write, but Mahalanobis needs a covariance matrix and three samples can't give a stable one. Euclidean lets the longest gaps dominate. Scoring each gap against its own tolerance is closer to the scaled Manhattan idea from the [Killourhy and Maxion benchmark](https://www.cs.cmu.edu/~keystroke/KillourhyMaxion09.pdf), and it lets the chart show exactly which gap cost points.
- **Keydown only, no hold times.** Hold times would add accuracy, but the task is about the gaps, and every extra feature needs its own bar, its own explanation and more ways for the arrays to drift out of sync.
- **Allow-list for edits, not a block-list.** Blocking paste is one line, but drag-drop, undo, cut and autofill all break the stamps in different ways. Cancelling everything except "one typed character" and "one Backspace" covers all of them at once.
- **Held keys are cancelled, not just skipped.** A held key sends repeated keydowns that also insert characters. Ignoring the stamp isn't enough, the repeat has to be `preventDefault`ed or the text and the array drift apart.
- **Backspace pops instead of restarting.** The stamps stay in step with the text, so the attempt is still scored. A correction leaves a big pause in the gaps, so enrollment refuses such samples and unlocking just scores low.

I also added the two optional items from the checklist: the strict/relative toggle and the last-5 attempt history.

## Limits

- The weights (20%, 25 ms, falloff of 4) were tuned on simulated typists, not on real people. In that simulation the default 70% line rejected about 2% of impostors and about 10% of genuine attempts. Real typing is messier, so expect to nudge the tolerance slider.
- The page shows the saved rhythm as the "expected" bars, which a real lock would never do. It is a requirement of the task.
- The profile is plain JSON in `localStorage`. This is a demo of the technique, not a security product.
- Timestamps are taken with `performance.now()` inside the handler, so they include a little event-loop jitter. `event.timeStamp` would be slightly cleaner, but the task asked for `performance.now()`.
- Desktop keyboards only. Phone keyboards send composed input that the handler rejects on purpose.

## One thing that went wrong

Cancelling `beforeinput` for everything also cancelled the Enter key, because Chrome sends it as `insertLineBreak`, and the form never submitted. It now passes that one through.

## Files

```
index.html   markup
style.css    layout and theme
script.js    everything else
fonts/       Anton (latin subset), SIL Open Font License 1.1
screenshots/ images used above
```

Run it by opening `index.html`, or with any static server (`python3 -m http.server`).
