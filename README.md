# CadenceLock (Lite)

**Live Demo:** https://task1-scriptwars.pages.dev/

Built for **Script Wars 2026 — Task #01**. CadenceLock is a passphrase lock that checks both what you type and the rhythm between your keystrokes. You type your phrase 3 times so it learns your timing and saves it in `localStorage`. After that, typing the same phrase with the same timing unlocks it, and typing too fast, too slow, or pausing throws the score off.

Built with plain HTML5 (`<main>`, `<section>`, `<form>`, `<output>`), CSS3 (custom properties for the lock states and progress bar), and Vanilla JavaScript (`keydown`, `paste`, `performance.now()`, and `localStorage`).

## Screenshots

| Unlocked | Cadence Bars (Unlocked) |
| --- | --- |
| ![Unlocked state](screenshots/unlocked.png) | ![Cadence bars unlocked](screenshots/unlocked-bars.png) |

| Denied (with Backspace pause) | Cadence Bars (Denied) |
| --- | --- |
| ![Denied state](screenshots/denied.png) | ![Cadence bars denied](screenshots/denied-bars.png) |

---

## README Questions

### 1. If I type 5 letters, hit Backspace twice, and then hold Shift for a capital letter, how does your `keydown` handler keep the timestamps synced with the actual text?

I keep an array called `stamps` in `script.js` that stores one `performance.now()` timestamp for every character currently in the input box. Every time something changes, the goal is to keep `stamps.length` equal to `field.value.length`.

Here is what happens step by step in `field.addEventListener('keydown', ...)`:

1. **Typing 5 letters:** Each normal letter has `e.key.length === 1`. Before recording it, `snapCaret()` pushes the cursor to the end of the input box so characters can only be added at the end, and then `stamps.push(performance.now())` saves the time. After 5 letters, both the text box and `stamps` have 5 items.
2. **Hitting Backspace twice:** When `e.key === 'Backspace'`, I run `snapCaret()` and call `stamps.pop()` to remove the last timestamp so it matches the deleted letter. I also bump the Backspace counter and mark `corrected = stamps.length > 0` (so enrollment knows Backspace was used). After 2 Backspaces, both the text and `stamps` are down to 3 items.
   *(If someone tries to delete a whole word or line using Ctrl/Alt/Cmd + Backspace, I block it and call `resetAttempt()` since I can't tell how many timestamps were removed.)*
3. **Holding Shift for a capital letter:** Pressing or holding `Shift` fires `keydown` with `e.key === 'Shift'`. Because `'Shift'` is 5 characters long, `if (e.key.length !== 1) return;` skips it completely—nothing gets added to `stamps`, even while holding it down. Then when you press the actual letter key while holding Shift, `e.key` is the capital letter (length 1). Shift is not blocked by the `shortcut` check (which only checks Ctrl, Cmd, and Alt), so it runs `snapCaret()` and pushes one timestamp into `stamps`. Now both the text and `stamps` have 4 items.

Here is the `keydown` handler in `script.js`:

```js
field.addEventListener('keydown', (e) => {
  if (e.isComposing) return;

  if (e.key === 'Enter') {
    if (e.repeat) e.preventDefault();
    return;
  }

  if (e.key === 'Backspace') {
    if (e.ctrlKey || e.altKey || e.metaKey) {
      // delete-word / delete-line removes a chunk we can't map back to timestamps
      e.preventDefault();
      resetAttempt('Cleared. Start the phrase again.');
      return;
    }
    snapCaret();
    if (stamps.length) {
      stamps.pop();
      bump('back');
      corrected = stamps.length > 0; // back to an empty field means the attempt is clean again
    }
    return;
  }

  if (e.key.length !== 1) return; // Shift, arrows, F-keys and friends are not part of the rhythm
  const shortcut = (e.ctrlKey || e.metaKey || e.altKey) && !e.getModifierState('AltGraph');
  if (shortcut) return;

  if (e.repeat) {
    // a held key would add characters with no real keystroke behind them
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

As a backup safety check, `beforeinput` blocks anything other than typing one character or deleting one character backward (like cut, undo, or autocorrect), and the `input` listener checks `inSync()` (`stamps.length === field.value.length`) and resets the attempt if the two ever get out of sync.

---

### 2. If the saved gap between two keys is 200ms and I type it in 300ms, what exact score does your code give me, and what changes when I drag the tolerance slider?

The scoring happens across `hit()`, `compare()`, and `verdictFor()` in `script.js`:

```js
const WOBBLE_FRACTION = 0.2;
const WOBBLE_FLOOR = 25; // ms
const FALLOFF = 4;

function hit(expected, spread, actual) {
  const wobble = Math.max(spread, expected * WOBBLE_FRACTION, WOBBLE_FLOOR);
  const miss = Math.abs(actual - expected) / wobble;
  return Math.max(0, 1 - miss / FALLOFF);
}

function compare(ref, gaps, how) {
  const n = Math.min(gaps.length, ref.mean.length);
  let shown = gaps;
  if (how === 'relative' && n > 0) {
    const k = avg(ref.mean.slice(0, n)) / avg(gaps.slice(0, n));
    shown = gaps.map((v) => v * k);
  }
  const hits = [];
  for (let i = 0; i < n; i++) {
    hits.push(hit(ref.mean[i], ref.spread[i], shown[i]));
  }
  return { shown, hits, score: n ? avg(hits) * 100 : null };
}

function verdictFor(gaps) {
  const r = compare(profile, gaps, mode);
  const pct = Math.round(r.score);
  const need = 100 - tolerance;
  return { ...r, pct, need, pass: pct >= need };
}
```

#### Exact score for 200ms expected vs. 300ms typed (in default `Strict ms` mode)

First, `hit()` picks a `wobble` value—basically how much natural wiggle room that gap gets. It takes the biggest of three numbers:
- `spread` (how much your 3 enrollment samples varied from the 200ms average, saved by `summarize()`)
- `expected * WOBBLE_FRACTION` = `200 * 0.2` = **40ms**
- `WOBBLE_FLOOR` = **25ms**

As long as your 3 enrollment tries had a `spread` of **40ms or less**, `wobble` is **40**:

1. `miss = Math.abs(300 - 200) / 40 = 100 / 40 = 2.5`
2. `hit(200, spread, 300) = Math.max(0, 1 - 2.5 / 4) = 1 - 0.625 = 0.375`

So `hit()` returns **`0.375`**. Inside `compare()`, that averages out to **`37.5%`**, and `verdictFor()` rounds it with `Math.round()` to **`38%`**.

Two small edge cases in the code:
- If your 3 enrollment samples were shaky on that key and had a `spread` bigger than `40ms`, `wobble` uses `spread` instead of `40`, which makes `miss` smaller and gives a score higher than `37.5%`.
- If you switch the scoring mode to **Relative speed**, `compare()` scales all of your typed gaps first (`k = avg(ref.mean) / avg(gaps)`) to match your saved overall speed before calling `hit()`.

#### What changes when I drag the tolerance slider?

Dragging the `#tol` slider **does not change the score** from `hit()` or `compare()`. Instead, it changes the passing mark needed to unlock:

```js
$('tol').addEventListener('input', (e) => {
  tolerance = Number(e.target.value);
  $('tol-out').textContent = `${tolerance}\%`; const need = 100 - tolerance; $('tol-hint').textContent = `Needs ${need}% similarity to unlock. Further right is more forgiving.`;
  if (last && last.gaps) say(resultLine(verdictFor(last.gaps), last.usedBackspace));
  renderLive();
});
```

- `tolerance` goes from `10` to `60` (starts at `30`), and the required score is `need = 100 - tolerance`.
- Dragging left to `10%` raises the passing mark to `90%` (stricter). Dragging right to `60%` drops it to `40%` (more forgiving).
- It also calls `renderLive()` right away, which slides the target line (`--at`) on the lock meter and re-checks your last attempt (`verdictFor(last.gaps)`)—so a denied attempt can flip to unlocked (or unlocked to denied) immediately as you drag it.
