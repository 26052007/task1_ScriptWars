CadenceLock(Lite) — https://task1-scriptwars.pages.dev/

This is my Task 01 project for Script Wars 2026. CadenceLock is a passphrase lock built with plain HTML, CSS, and JavaScript that checks both what you type and the rhythm between your keystrokes. You type a phrase 3 times so it learns your timing and saves it in `localStorage`, and after that you have to type the same phrase with the same timing to unlock it.

![Unlocked state](screenshots/unlocked.png) ![Cadence bars unlocked](screenshots/unlocked-bars.png) ![Denied state](screenshots/denied.png) ![Cadence bars denied](screenshots/denied-bars.png)

1) To keep the timestamps synced with the actual text when someone types 5 letters, hits Backspace twice, and holds Shift for a capital letter, I use an array called `stamps` in `script.js` that stores one `performance.now()` timestamp for every character currently in the input box. When you type 5 normal letters, each one passes the `e.key.length === 1` check in my `keydown` handler, `snapCaret()` moves the cursor to the end of the box so characters can only be added at the end, and `stamps.push(performance.now())` saves the time. That leaves 5 letters and 5 timestamps. When you hit Backspace twice, the `e.key === 'Backspace'` branch runs `snapCaret()` and calls `stamps.pop()` each time to drop the last timestamp along with the deleted letter, bringing both the text and `stamps` down to 3. If someone holds Ctrl, Alt, or Cmd with Backspace to delete a whole word or line, I block it and call `resetAttempt()` because I cannot map a big chunk back to individual timestamps. Then when you hold Shift for a capital letter, pressing Shift fires a `keydown` event where `e.key` is `'Shift'`, which has a length of 5, so `if (e.key.length !== 1) return;` skips it completely and adds nothing to `stamps`. Once you press the letter key while holding Shift, `e.key` is that single capital letter, it is not blocked by the `shortcut` check (which only skips Ctrl, Cmd, and Alt), and one timestamp is pushed into `stamps`, leaving 4 letters and 4 timestamps. As a backup, my `beforeinput` listener blocks edits like cut, undo, or autocorrect, and the `input` listener checks `inSync()` to make sure `stamps.length === field.value.length` and resets the attempt if they ever go out of sync.

```js
field.addEventListener('keydown', (e) => {
  if (e.isComposing) return;

  if (e.key === 'Enter') {
    if (e.repeat) e.preventDefault();
    return;
  }

  if (e.key === 'Backspace') {
    if (e.ctrlKey || e.altKey || e.metaKey) {
      e.preventDefault();
      resetAttempt('Cleared. Start the phrase again.');
      return;
    }
    snapCaret();
    if (stamps.length) {
      stamps.pop();
      bump('back');
      corrected = stamps.length > 0;
    }
    return;
  }

  if (e.key.length !== 1) return;
  const shortcut = (e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState('AltGraph');
  if (shortcut) return;

  if (e.repeat) {
    e.preventDefault();
    bump('repeat');
    return;
  }
  if (field.value.length >= MAX_LEN) {
    e.preventDefault();
    return;
  }

  snapCaret();
  if (!stamps.length) {
    last = null;
    say('');
  }
  stamps.push(performance.now());
});
```

2) For the scoring function, `hit()` in `script.js` first picks a `wobble` value, which is the wiggle room allowed for that gap, by taking the biggest of three numbers: your saved `spread` from the 3 setup tries, 20% of the expected gap (`expected * WOBBLE_FRACTION`), or the 25ms minimum (`WOBBLE_FLOOR`). When the saved gap is 200ms, 20% of it is 40ms, so as long as your setup `spread` on that key was 40ms or less, `wobble` is 40. Typing that gap in 300ms puts you off by 100ms, so `miss` becomes `100 / 40 = 2.5`, and `hit()` runs `Math.max(0, 1 - 2.5 / 4)` using `FALLOFF = 4`, which gives `0.375`. Inside `compare()`, that becomes `37.5%`, and `verdictFor()` rounds it with `Math.round()` to `38%`. The only times that changes are if your 3 setup tries had a `spread` bigger than 40ms on that gap (which makes `wobble` larger and gives a higher score), or if you switch from Strict ms to Relative speed mode, where `compare()` scales all your typed gaps to match your saved overall speed before calling `hit()`.

Dragging the tolerance slider (`#tol`) does not change the score that `hit()` or `compare()` gives you. Instead, it changes the passing mark needed to unlock, which `verdictFor()` calculates as `need = 100 - tolerance`. The slider goes from 10% to 60% and starts at 30%, so dragging it left to 10% makes it stricter by needing 90%, while dragging it right to 60% makes it more forgiving by dropping the needed score to 40%. As you drag it, the slider's `input` listener updates the hint text, moves the target mark on the lock bar using `renderLive()`, and re-checks your last attempt with `verdictFor(last.gaps)`, so a denied attempt can flip to unlocked right away without retyping.
