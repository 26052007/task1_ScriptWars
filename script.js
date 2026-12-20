'use strict';

const PROFILE_KEY = 'cadencelock.profile';
const HISTORY_KEY = 'cadencelock.history';
const REPS = 3;
const MIN_LEN = 8;
const MAX_LEN = 32;
const MAX_PAUSE = 2500; // ms. Only enforced while enrolling, a pause that long would poison the average.

// scoring knobs, see "How the score works" in the README
const WOBBLE_FRACTION = 0.2;
const WOBBLE_FLOOR = 25; // ms
const FALLOFF = 4;

const $ = (id) => document.getElementById(id);
const field = $('phrase');
const form = $('gate');
const bars = $('bars');

const guardOut = { paste: $('g-paste'), repeat: $('g-repeat'), back: $('g-back') };
const guardCount = { paste: 0, repeat: 0, back: 0 };

let profile = loadProfile();
let history = read(HISTORY_KEY) || [];
let draft = { phrase: '', reps: [] }; // enrollment in progress, lost on reload on purpose
let stamps = [];       // performance.now() of each keydown, one entry per character in the field
let corrected = false; // Backspace used in the current attempt
let last = null;       // what the lock panel shows after Enter: { gaps } or { wrong: true }
let mode = 'strict';
let tolerance = 30;
let resetArmed = null;

/* ---------- storage ---------- */

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage blocked or full, the profile just won't survive a reload
  }
}

function loadProfile() {
  const p = read(PROFILE_KEY);
  const ok = p && typeof p.phrase === 'string' && Array.isArray(p.mean) && Array.isArray(p.spread);
  return ok ? p : null;
}

/* ---------- timing maths ---------- */

const avg = (list) => list.reduce((sum, v) => sum + v, 0) / list.length;

function getIntervals(times) {
  const deltas = [];
  for (let i = 1; i < times.length; i++) {
    deltas.push(times[i] - times[i - 1]);
  }
  return deltas;
}

// mean gap per position, plus how far the enrollment samples strayed from it
function summarize(reps) {
  const mean = [];
  const spread = [];
  for (let i = 0; i < reps[0].length; i++) {
    const col = reps.map((r) => r[i]);
    const m = avg(col);
    mean.push(m);
    spread.push(avg(col.map((v) => Math.abs(v - m))));
  }
  return { mean, spread };
}

// 1 when the gap is spot on, falling in a straight line to 0 at FALLOFF "wobbles" away
function hit(expected, spread, actual) {
  const wobble = Math.max(spread, expected * WOBBLE_FRACTION, WOBBLE_FLOOR);
  const miss = Math.abs(actual - expected) / wobble;
  return Math.max(0, 1 - miss / FALLOFF);
}

function compare(ref, gaps, how) {
  const n = Math.min(gaps.length, ref.mean.length);
  let shown = gaps;
  if (how === 'relative' && n > 0) {
    // squash the attempt to the saved overall speed first, so only the shape is judged
    const k = avg(ref.mean.slice(0, n)) / avg(gaps.slice(0, n));
    shown = gaps.map((v) => v * k);
  }
  const hits = [];
  for (let i = 0; i < n; i++) {
    hits.push(hit(ref.mean[i], ref.spread[i], shown[i]));
  }
  return { shown, hits, score: n ? avg(hits) * 100 : null };
}

/* ---------- input handling ---------- */

function inSync() {
  return stamps.length === field.value.length;
}

function snapCaret() {
  const end = field.value.length;
  field.setSelectionRange(end, end);
}

function resetAttempt(msg) {
  stamps.length = 0;
  corrected = false;
  field.value = '';
  if (msg !== undefined) say(msg);
  renderLive();
}

function bump(kind) {
  guardCount[kind]++;
  const o = guardOut[kind];
  o.textContent = guardCount[kind];
  o.classList.remove('pulse');
  void o.offsetWidth; // restart the animation if it is already running
  o.classList.add('pulse');
}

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

// Only a single typed character or a one-step Backspace may change the field.
// Undo, cut, forward delete, autocorrect and drag-and-drop all fall through to preventDefault.
field.addEventListener('beforeinput', (e) => {
  const t = e.inputType;
  if (t === 'insertText' && e.data && e.data.length === 1) return;
  if (t === 'deleteContentBackward') return;
  if (t === 'insertLineBreak') return; // Enter: cancelling this also cancels the form submit
  e.preventDefault();
});

field.addEventListener('input', () => {
  if (!inSync()) {
    resetAttempt('Lost track of the keystrokes, start that one over.');
    return;
  }
  renderLive();
});

for (const type of ['paste', 'drop']) {
  field.addEventListener(type, (e) => {
    e.preventDefault();
    bump('paste');
    say('Pasting is blocked. Type it out.');
  });
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = field.value;
  if (!text) {
    say('Type the phrase first.');
    return;
  }
  if (!inSync()) {
    resetAttempt('Lost track of the keystrokes, start that one over.');
    return;
  }

  const gaps = getIntervals(stamps);
  const clean = !corrected;
  stamps.length = 0;
  corrected = false;
  field.value = '';

  if (profile) {
    tryUnlock(text, gaps, !clean);
  } else {
    addSample(text, gaps, clean);
  }
  renderLive();
});

$('clear').addEventListener('click', () => {
  resetAttempt('');
  field.focus();
});

$('reset').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  if (!resetArmed) {
    btn.textContent = 'Click again to erase';
    resetArmed = setTimeout(disarmReset, 3000);
    return;
  }
  disarmReset();
  profile = null;
  history = [];
  last = null;
  draft = { phrase: '', reps: [] };
  write(PROFILE_KEY, null);
  write(HISTORY_KEY, null);
  resetAttempt('Profile erased. Enroll a new phrase.');
  renderStage();
  renderHistory();
  field.focus();
});

function disarmReset() {
  clearTimeout(resetArmed);
  resetArmed = null;
  $('reset').textContent = 'Reset profile';
}

/* ---------- enrollment and unlock ---------- */

function addSample(text, gaps, clean) {
  if (text.length < MIN_LEN) {
    say(`Use at least ${MIN_LEN} characters so there is a rhythm to measure.`);
    return;
  }
  if (draft.phrase && text !== draft.phrase) {
    say(`That isn't the same phrase. Type "${draft.phrase}" exactly.`);
    return;
  }
  if (!clean) {
    say('You used Backspace, which throws the rhythm off. Type it again without fixing anything.');
    return;
  }
  if (gaps.some((g) => g > MAX_PAUSE)) {
    say('There was a long pause in that one. Try again at a steady pace.');
    return;
  }

  draft.phrase = text;
  draft.reps.push(gaps);

  if (draft.reps.length < REPS) {
    say(`Sample ${draft.reps.length} saved. ${REPS - draft.reps.length} to go.`);
  } else {
    const { mean, spread } = summarize(draft.reps);
    profile = { phrase: draft.phrase, reps: draft.reps, mean, spread, made: Date.now() };
    write(PROFILE_KEY, profile);
    draft = { phrase: '', reps: [] };
    last = null;
    say('Profile saved. Type the phrase to unlock.');
  }
  renderStage();
}

function tryUnlock(text, gaps, usedBackspace) {
  if (text !== profile.phrase) {
    last = { wrong: true };
    logAttempt(false, null);
    say("That isn't the phrase, so the rhythm wasn't checked.");
    return;
  }
  last = { gaps, usedBackspace };
  const r = verdictFor(gaps);
  logAttempt(r.pass, r.pct);
  say(resultLine(r, usedBackspace));
}

function verdictFor(gaps) {
  const r = compare(profile, gaps, mode);
  const pct = Math.round(r.score);
  const need = 100 - tolerance;
  return { ...r, pct, need, pass: pct >= need };
}

function resultLine(r, usedBackspace) {
  const base = `Rhythm matched ${r.pct}%, needed ${r.need}%.`;
  return !r.pass && usedBackspace ? `${base} You used Backspace, and the pause shows up in the gaps.` : base;
}

function logAttempt(pass, pct) {
  history.unshift({ at: Date.now(), pass, pct });
  history = history.slice(0, 5);
  write(HISTORY_KEY, history);
  renderHistory();
}

/* ---------- rendering ---------- */

function say(msg) {
  $('note').textContent = msg;
}

function phraseText() {
  return (profile && profile.phrase) || draft.phrase || field.value;
}

// what the typed gaps are measured against, or null on the very first sample
function reference() {
  if (profile) return profile;
  if (draft.reps.length) return summarize(draft.reps);
  return null;
}

function renderStage() {
  const enrolling = !profile;
  document.body.dataset.mode = enrolling ? 'enroll' : 'verify';
  $('stage-h').textContent = enrolling ? 'Enroll your rhythm' : 'Unlock';
  $('go-label').textContent = enrolling ? 'Save sample' : 'Check rhythm';
  $('reset').hidden = enrolling;
  field.placeholder = enrolling && !draft.phrase ? 'script wars 2026' : '';

  const steps = document.querySelectorAll('#steps li');
  steps.forEach((li, i) => li.classList.toggle('done', profile ? true : i < draft.reps.length));

  const prompt = $('prompt');
  if (!enrolling) {
    prompt.textContent = 'Type your passphrase and press Enter. The bars compare your saved rhythm with the one you just typed.';
  } else if (!draft.phrase) {
    prompt.textContent = `Pick a phrase you can type the same way every time (${MIN_LEN}+ characters), then press Enter. You'll type it ${REPS} times. Whatever you type first becomes the passphrase.`;
  } else {
    prompt.textContent = `Sample ${draft.reps.length + 1} of ${REPS}. Type "${draft.phrase}" again at your normal speed.`;
  }
  renderLive();
}

function renderLive() {
  renderStatus();
  renderChart();
}

function renderStatus() {
  const need = 100 - tolerance;
  const live = stamps.length > 1 && profile ? compare(profile, getIntervals(stamps), mode) : null;
  let state, word, figure, caption, meter = null;

  if (!profile) {
    state = 'enroll';
    word = 'Enrolling';
    figure = `${draft.reps.length}/${REPS}`;
    caption = 'Unlock strictness applies once a profile exists';
  } else if (stamps.length) {
    state = 'typing';
    word = 'Listening';
    figure = '--';
    meter = live ? live.score : 0;
    caption = live ? `Match so far, needs ${need}% at the end` : `Needs ${need}% to unlock`;
  } else if (last && last.gaps) {
    const r = verdictFor(last.gaps);
    state = r.pass ? 'unlocked' : 'denied';
    word = r.pass ? 'Unlocked' : 'Denied';
    figure = `${r.pct}%`;
    meter = r.score;
    caption = `Needs ${need}% to unlock`;
  } else if (last && last.wrong) {
    state = 'denied';
    word = 'Denied';
    figure = '--';
    caption = 'Wrong phrase';
  } else {
    state = 'locked';
    word = 'Locked';
    figure = '--';
    caption = `Needs ${need}% to unlock`;
  }

  document.body.dataset.state = state;
  $('word').textContent = word;
  $('figure').textContent = figure;
  $('meter-cap').textContent = caption;
  $('mark').style.setProperty('--at', need);
  $('fill').style.setProperty('--score', meter === null ? 0 : Math.round(meter));
  $('status').dataset.live = meter !== null && meter < need ? 'low' : 'ok';
}

let cols = [];

function growCols(n) {
  while (cols.length < n) {
    const root = document.createElement('div');
    root.className = 'col';
    root.innerHTML = '<div class="pair"><i class="b exp"></i><i class="b act"></i></div><span class="ch"></span><span class="dt"></span>';
    bars.append(root);
    cols.push({
      root,
      exp: root.querySelector('.exp'),
      act: root.querySelector('.act'),
      ch: root.querySelector('.ch'),
      dt: root.querySelector('.dt'),
    });
  }
  while (cols.length > n) cols.pop().root.remove();
}

function renderChart() {
  const ref = reference();
  let gaps = [];
  if (stamps.length > 1) gaps = getIntervals(stamps);
  else if (!stamps.length && last && last.gaps) gaps = last.gaps;

  let shown = gaps;
  let hits = [];
  if (ref && gaps.length) {
    const r = compare(ref, gaps, mode);
    shown = r.shown;
    hits = r.hits;
  }

  const n = Math.max(ref ? ref.mean.length : 0, gaps.length);
  growCols(n);
  bars.classList.toggle('empty', n === 0);
  if (!n) return;

  const peak = Math.max(...(ref ? ref.mean : [0]), 0);
  const top = Math.max(300, peak * 1.6);
  const text = phraseText();

  cols.forEach((c, i) => {
    const e = ref ? ref.mean[i] : undefined;
    const a = shown[i];

    c.exp.style.setProperty('--h', e === undefined ? 0 : Math.min(e / top, 1));
    c.act.style.setProperty('--h', a === undefined ? 0 : Math.min(a / top, 1));
    c.root.classList.toggle('over', a !== undefined && a > top);
    c.root.classList.toggle('off', hits[i] !== undefined && hits[i] < 0.5);
    c.ch.textContent = text[i + 1] === ' ' ? '·' : (text[i + 1] || '');

    if (a !== undefined && e !== undefined) {
      const d = Math.round(a - e);
      c.dt.textContent = (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d);
    } else if (e !== undefined) {
      c.dt.textContent = Math.round(e);
    } else {
      c.dt.textContent = a === undefined ? '' : Math.round(a);
    }
    c.root.title = `${e === undefined ? '-' : Math.round(e)} ms expected, ${a === undefined ? '-' : Math.round(a)} ms typed`;
  });
}

function renderHistory() {
  const list = $('hist');
  list.replaceChildren();
  if (!history.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = 'Nothing yet.';
    list.append(li);
    return;
  }
  for (const h of history) {
    const li = document.createElement('li');
    li.className = h.pass ? 'ok' : 'no';
    const when = document.createElement('time');
    when.textContent = new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const res = document.createElement('span');
    res.textContent = h.pass ? 'Unlocked' : 'Denied';
    const pct = document.createElement('strong');
    pct.textContent = h.pct === null ? 'wrong text' : `${h.pct}%`;
    li.append(when, res, pct);
    list.append(li);
  }
}

/* ---------- settings ---------- */

$('tol').addEventListener('input', (e) => {
  tolerance = Number(e.target.value);
  $('tol-out').textContent = `${tolerance}%`;
  const need = 100 - tolerance;
  $('tol-hint').textContent = `Needs ${need}% similarity to unlock. Further right is more forgiving.`;
  if (last && last.gaps) say(resultLine(verdictFor(last.gaps), last.usedBackspace));
  renderLive();
});

document.querySelectorAll('input[name="mode"]').forEach((r) => {
  r.addEventListener('change', () => {
    mode = r.value;
    $('mode-hint').textContent = mode === 'strict'
      ? 'Compares raw gaps in milliseconds.'
      : 'Rescales your attempt to the saved overall speed, so only the rhythm is judged.';
    if (last && last.gaps) say(resultLine(verdictFor(last.gaps), last.usedBackspace));
    renderLive();
  });
});

renderStage();
renderHistory();
