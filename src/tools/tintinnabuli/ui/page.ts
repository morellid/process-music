// Tintinnabuli page: the piece playing now (fixed, shown whole) and the next piece, which the controls edit.
// Nothing changes a piece while it plays (D6); the next one starts after a short silence, or at once on request.
import './style.css';
import { EnsembleOutput, INSTRUMENTS, type InstrumentName, type Routing } from '../../../runtime/ensemble-output';
import { Player, type Director } from '../../../runtime/player';
import { midiAudioTime } from '../../../runtime/live-midi';
import { createMidiOutputControl } from '../../../runtime/midi-output-control';
import { mountStudio } from '../../../runtime/studio-shell';
import { ScheduledGates } from '../../../runtime/scheduled-gates';
import { compose, describe, randomSpec, routingFor, tonicName, type Composition } from '../compose';
import { CYCLE, elapsed, finished, initialState, step, type Piece, type TintiState } from '../engine';
import { CANONS, MODE_CYCLES, PROCESSES, T_VOICES, type Spec } from '../model';
import { SCORE_VOICES, scoreMidi } from '../midi';
import { drawScore } from './score';

import.meta.hot?.on('vite:beforeUpdate', () => location.reload());

const seed = () => Math.floor(Math.random() * 1e9);
const pieceOf = (spec: Spec): Piece => ({ pulsesPerMinute: spec.unitsPerMinute, cycleLength: CYCLE, composition: compose(spec) });
const pianoOnly = (routing: Routing): Routing => Object.fromEntries(Object.keys(routing).map((layer) => [layer, 'piano']));

let next = randomSpec(seed());
let keep = false; // keep the next-piece settings for every following piece, instead of a fresh random one
let upcoming: Piece | undefined; // the following piece, composed and routed once the current one has ended

const ctx = new AudioContext();
const master = ctx.createGain();
master.connect(ctx.destination);
const first = pieceOf(randomSpec(seed()));
const output = new EnsembleOutput(ctx, master, routingFor(first.composition));
const player = new Player<TintiState, Piece, Record<string, never>>(ctx, output, step, initialState(), first, {});
(window as unknown as { player: typeof player }).player = player;
const scheduled = new ScheduledGates();
let pausePending = false;
const liveMidi = createMidiOutputControl(ctx, SCORE_VOICES, () => scheduled.notes, () => player.playing && !pausePending);
player.onTick = liveMidi.tick;
/** Audio time of the cycle being scheduled: the director places the pedal against it. */
let cycleTime = 0;
player.onScheduledCycle = (time) => {
  cycleTime = time;
  scheduled.prune(midiAudioTime(ctx, performance.now()));
};
output.onScheduledNote = (note, voice, retriggerTime) => scheduled.note(note, voice, retriggerTime);

function stopPlayback() {
  liveMidi.suspend();
  scheduled.clear();
  player.stop();
}

/** Compose the next spec; a fresh random next is drawn unless the settings are kept. */
function takeNext(): Piece {
  const piece = pieceOf(next);
  if (!keep) next = randomSpec(seed());
  queueMicrotask(renderNext);
  return piece;
}

// Between pieces is the only moment anything changes (D6). When the silence after a piece begins, the following
// piece is composed and routed (its samples were preloaded while the controls showed it); when the silence ends, it starts.
// Notes already scheduled keep the instrument they were scheduled on, so routing early never recolours the old piece.
// The pedal is part of the performance of each piece: down with its first note, up when its last chord ends, so the
// sympathetic strings of a Resonant instrument ring through the piece and its tail fades in the silence after it.
const between: Director<TintiState, Piece, Record<string, never>> = {
  hear(state, _events, _targets, piece) {
    const cycleSeconds = (60 / piece.pulsesPerMinute) * piece.cycleLength;
    if (elapsed(state, piece) === piece.cycleLength && piece.composition.spec.pedal) output.pedal(true, cycleTime);
    if (elapsed(state, piece) < piece.composition.length) return undefined;
    if (!upcoming) {
      output.pedal(false, cycleTime + cycleSeconds);
      upcoming = takeNext();
      output.route(routingFor(upcoming.composition)).catch(() => {}); // on failure the old routing (or piano) plays
    }
    if (!finished(state, piece)) return undefined;
    const edit = upcoming;
    upcoming = undefined;
    return { edit };
  },
};
player.director = between;

// ---- Page ------------------------------------------------------------------

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e: HTMLElement = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e as HTMLElementTagNameMap[K];
}

const playButton = el('button', { className: 'studio-transport', textContent: 'Start' });
const pauseButton = el('button', { textContent: 'Pause', disabled: true });
const volumeInput = el('input', { type: 'range', min: '0', max: '1', step: '0.01' });
const reverbInput = el('input', { type: 'range', min: '0', max: '1', step: '0.01' });
const nextButton = el('button', { textContent: 'Next piece now', title: 'start the next piece at once' });
const saveMidi = el('button', { textContent: 'Download score MIDI', disabled: true });
const status = el('span', { id: 'status', textContent: 'stopped' });
const nowText = el('p', { className: 'now' });
const canvas = el('canvas');
const controls = el('div', { id: 'controls' });
const nextText = el('p', { className: 'muted' });
const soundsToggle = el('button', { className: 'sounds-toggle', textContent: 'Instrument controls', type: 'button' });
const soundsPanel = el('div', { id: 'sound-controls', hidden: true });
soundsToggle.setAttribute('aria-expanded', 'false');
soundsToggle.setAttribute('aria-controls', 'sound-controls');
const synthLink = el('a', { href: 'https://morellid.github.io/resonant-synth/', textContent: 'Resonant Synth' });

mountStudio(
  el('header', {}, el('h1', { textContent: 'Tintinnabuli' }), playButton, pauseButton, el('label', { className: 'volume' }, 'volume ', volumeInput), el('label', { className: 'volume' }, 'reverb ', reverbInput), nextButton, saveMidi, ...liveMidi.elements, status),
  el('main', {},
    el('section', {}, el('h2', { textContent: 'Now playing' }), nowText, el('div', { className: 'score' }, canvas),
      el('p', { className: 'muted', textContent: 'Each colour is one voice of the canon: the melodic M voice solid, its T voice (notes of the tonic triad) lighter. The form is fixed before the first note.' })),
    el('section', {}, el('h2', { textContent: 'Next piece' }), controls, nextText,
      el('div', { className: 'sounds' }, el('h2', { textContent: 'Sounds' }),
        el('p', { className: 'muted' }, 'Most pieces play on ', synthLink,
          ', an original struck instrument synthesised in this page. The piano, marimba and vibraphone are sampled.'),
        soundsToggle, soundsPanel)),
  ),
);

// ---- Next-piece controls: they edit `next`, never the piece that is playing ----

const label = (text: string, input: HTMLElement) => el('label', {}, text, input);
function select<V>(text: string, options: [V, string][], get: () => V, set: (v: V) => void) {
  const s = el('select');
  options.forEach(([, name]) => s.append(el('option', { textContent: name })));
  s.onchange = () => { set(options[s.selectedIndex]![0]); renderNext(); };
  return { node: label(text, s), sync: () => { s.selectedIndex = options.findIndex(([v]) => JSON.stringify(v) === JSON.stringify(get())); } };
}
function range(text: string, min: number, max: number, get: () => number, set: (v: number) => void, show = (v: number) => String(v)) {
  const input = el('input', { type: 'range', min: String(min), max: String(max), step: '1' });
  const out = el('output');
  input.oninput = () => { set(Number(input.value)); renderNext(); };
  return { node: el('label', {}, text, input, out), sync: () => { input.value = String(get()); out.textContent = show(get()); } };
}

const keys: [{ key: number; minor: boolean }, string][] = Array.from({ length: 9 }, (_, i) => i - 4).flatMap((key) =>
  [true, false].map((minor): [{ key: number; minor: boolean }, string] => [{ key, minor }, tonicName({ ...next, key, minor })]));
const instruments = Object.keys(INSTRUMENTS).map((name): [InstrumentName, string] => [name as InstrumentName, name]);
const ordinal = (p: number) => (p === 1 ? '1st' : '2nd');

const fields = [
  select('key', keys, () => ({ key: next.key, minor: next.minor }), (v) => { next = { ...next, ...v }; }),
  select('process', PROCESSES.map((k) => [k, k]), () => next.process.kind, (kind) => { next = { ...next, process: { ...next.process, kind } }; }),
  range('phrases up to', 2, 10, () => next.process.n, (n) => { next = { ...next, process: { ...next.process, n } }; }),
  select('M modes', MODE_CYCLES.map((m) => [m, m.join(', ')]), () => next.modes, (modes) => { next = { ...next, modes }; }),
  select('T voice', T_VOICES.map((t) => [t, `${t.side} ${ordinal(t.position)}`]), () => next.t, (t) => { next = { ...next, t }; }),
  select('canon', CANONS.map((c) => [c, c.length > 1 ? c.join(':') : 'one voice']), () => next.speeds, (speeds) => { next = { ...next, speeds }; }),
  range('breath', 1, 3, () => next.breath, (breath) => { next = { ...next, breath }; }, (v) => `${v} unit${v > 1 ? 's' : ''}`),
  range('tempo', 40, 120, () => next.unitsPerMinute, (unitsPerMinute) => { next = { ...next, unitsPerMinute }; }, (v) => `${v}/min`),
  select('M on', instruments, () => next.instruments.m, (m) => { next = { ...next, instruments: { ...next.instruments, m } }; }),
  select('T on', instruments, () => next.instruments.t, (t) => { next = { ...next, instruments: { ...next.instruments, t } }; }),
  select('pedal', [[true, 'through the piece'], [false, 'off']], () => next.pedal, (pedal) => { next = { ...next, pedal }; }),
];
const keepBox = el('input', { type: 'checkbox' });
keepBox.onchange = () => { keep = keepBox.checked; };
const shuffle = el('button', { textContent: 'Shuffle', title: 'a new random next piece' });
shuffle.onclick = () => { next = randomSpec(seed()); renderNext(); };
controls.append(...fields.map((f) => f.node), el('label', { className: 'keep' }, keepBox, 'keep these settings for every piece'), el('div', { className: 'buttons' }, shuffle));

function renderNext() {
  for (const f of fields) f.sync();
  const composition = compose(next);
  nextText.textContent = `next: ${describe(next, composition.length)}`;
  output.preload(routingFor(composition)).catch(() => {}); // in time for the switch; a failure falls back to piano then
}

// ---- Sounds: Resonant Synth parameters, per instrument, hidden until asked for ----
// Unlike the next-piece controls these change the sound at once, the playing piece included: they are the
// instrument's knobs, not the composition's. Changes are kept in this browser.

const RESONANT = (Object.keys(INSTRUMENTS) as InstrumentName[]).filter((name) => 'resonant' in INSTRUMENTS[name]);
const SOUNDS_KEY = 'tintinnabuli.sounds';
type Edits = Partial<Record<InstrumentName, Record<string, number>>>;
function storedEdits(): Edits {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(SOUNDS_KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Edits) : {};
  } catch {
    return {};
  }
}
const edits = storedEdits();
for (const name of RESONANT) for (const [id, value] of Object.entries(edits[name] ?? {})) if (Number.isFinite(value)) output.setResonantParam(name, id, value);
const saveEdits = () => localStorage.setItem(SOUNDS_KEY, JSON.stringify(edits));

let soundName: InstrumentName = 'resonant piano';
let built = false;
const soundSelect = el('select');
const sliders = el('div', { className: 'sliders' });
const resetSound = el('button', { textContent: 'Reset to preset', type: 'button' });

function playingNow(): Set<InstrumentName> {
  return new Set(Object.values(routingFor(player.piece.composition)));
}
function fillSoundSelect() {
  const now = playingNow();
  soundSelect.replaceChildren(...RESONANT.map((name) =>
    el('option', { value: name, textContent: now.has(name) ? `${name} (in this piece)` : name })));
  soundSelect.value = soundName;
}

async function buildSounds() {
  if (built) return;
  built = true;
  soundsPanel.append(el('p', { className: 'muted', textContent: 'loading Resonant Synth...' }));
  let params;
  try {
    params = await output.resonantParams();
  } catch (error) {
    built = false;
    soundsPanel.replaceChildren(el('p', { className: 'muted', textContent: `could not load Resonant Synth (${String(error)})` }));
    return;
  }
  const rows = params.map((spec) => {
    // A log parameter (times) moves evenly in ratio, so short and long values both get room on the slider.
    const toSlider = (v: number) => (spec.log ? Math.log(v / spec.min) / Math.log(spec.max / spec.min) : (v - spec.min) / (spec.max - spec.min)) * 1000;
    const fromSlider = (x: number) => (spec.log ? spec.min * (spec.max / spec.min) ** (x / 1000) : spec.min + ((spec.max - spec.min) * x) / 1000);
    const input = el('input', { type: 'range', min: '0', max: '1000', step: '1' });
    const out = el('output');
    const show = (v: number) => { out.textContent = `${v.toFixed(spec.max - spec.min > 10 ? 1 : 2)}${spec.unit ? ` ${spec.unit}` : ''}`; };
    input.oninput = () => {
      const v = Number(fromSlider(Number(input.value)).toPrecision(3));
      output.setResonantParam(soundName, spec.id, v);
      edits[soundName] = { ...edits[soundName], [spec.id]: v };
      saveEdits();
      show(v);
    };
    const sync = () => {
      const v = output.resonantPatch(soundName)[spec.id] ?? spec.default;
      input.value = String(Math.round(toSlider(v)));
      show(v);
    };
    return { node: el('label', {}, spec.name, input, out), sync };
  });
  const syncAll = () => { fillSoundSelect(); for (const r of rows) r.sync(); };
  soundSelect.onchange = () => { soundName = soundSelect.value as InstrumentName; syncAll(); };
  resetSound.onclick = () => {
    output.resetResonant(soundName);
    delete edits[soundName];
    saveEdits();
    syncAll();
  };
  sliders.replaceChildren(...rows.map((r) => r.node));
  soundsPanel.replaceChildren(
    el('label', {}, 'instrument', soundSelect),
    sliders,
    el('div', { className: 'buttons' }, resetSound),
    el('p', { className: 'muted', textContent: 'Changes are heard at once, in the piece playing too, and kept in this browser.' }),
  );
  syncAll();
  soundsRefresh = syncAll;
}
let soundsRefresh = () => {};

soundsToggle.onclick = () => {
  const open = soundsPanel.hidden;
  soundsPanel.hidden = !open;
  soundsToggle.setAttribute('aria-expanded', String(open));
  if (!open) return;
  const now = [...playingNow()].find((name) => RESONANT.includes(name));
  if (now) soundName = now;
  if (built) soundsRefresh();
  else void buildSounds();
};

// ---- Now playing: description and the whole score with a moving playhead ----

/** Where the playhead was at a known audio time; onCycle fires when a cycle starts sounding. */
let mark = { position: 0, time: 0 };
let shown = player.piece.composition;

player.onCycle = (state) => {
  shown = state.playing ?? shown;
  mark = { position: elapsed(state, player.piece) - CYCLE, time: ctx.currentTime };
  renderStatus();
};

function position() {
  if (!player.playing) return 0;
  return Math.min(shown.length, mark.position + ((ctx.currentTime - mark.time) * shown.spec.unitsPerMinute) / 60);
}

let drawn: { composition?: Composition; position: number; width: number } = { position: -1, width: 0 };
function frame() {
  const p = position(), width = canvas.parentElement!.clientWidth;
  if (width > 0 && (drawn.composition !== shown || Math.abs(drawn.position - p) > 0.05 || drawn.width !== width)) {
    drawScore(canvas, shown, p);
    nowText.textContent = describe(shown.spec, shown.length);
    drawn = { composition: shown, position: p, width };
    saveMidi.disabled = false;
  }
  requestAnimationFrame(frame);
}

saveMidi.onclick = () => {
  if (!drawn.composition) return;
  const bytes = scoreMidi(drawn.composition);
  const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/midi' }));
  el('a', { href: url, download: 'tintinnabuli.mid' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function renderStatus() {
  pauseButton.textContent = player.paused ? 'Resume' : 'Pause';
  pauseButton.disabled = !player.playing;
  playButton.textContent = player.playing ? 'Stop' : 'Start';
  if (!player.playing) return void (status.textContent = 'stopped');
  const s = (u: number) => Math.round((u * 60) / shown.spec.unitsPerMinute);
  const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  status.textContent = player.paused ? 'paused' : `${clock(s(Math.min(position(), shown.length)))} / ${clock(s(shown.length))}`;
}

// ---- Transport ------------------------------------------------------------

async function start() {
  status.textContent = 'loading instruments...';
  try {
    await player.start();
  } catch {
    // A sample library failed to load: play this piece on the piano rather than not at all.
    output.ready = output.route(pianoOnly(routingFor(player.piece.composition)));
    try {
      await player.start();
    } catch (error) {
      status.textContent = `could not start (${String(error)})`;
    }
  }
  renderStatus();
}

/** Back to the first note of the current piece: a form is heard whole. */
function rewind() {
  player.state = initialState();
  mark = { position: 0, time: 0 };
}

playButton.onclick = async () => {
  if (!player.playing) return start();
  stopPlayback();
  rewind();
  renderStatus();
};
pauseButton.onclick = async () => {
  if (player.paused) await player.resume();
  else {
    pausePending = true;
    liveMidi.suspend();
    try { await player.pause(); }
    finally { pausePending = false; }
  }
  renderStatus();
};
// A clean cut: stop the old piece (nothing of it overlaps the new one), route, then start the next from its first note.
nextButton.onclick = async () => {
  const playing = player.playing;
  stopPlayback();
  const piece = upcoming ?? takeNext();
  upcoming = undefined;
  await output.route(routingFor(piece.composition)).catch(() => {});
  player.edit(piece, 'ui');
  rewind();
  if (playing) await start();
  else renderStatus();
};

const stored = localStorage.getItem('tintinnabuli.volume');
let volume = stored !== null && Number.isFinite(Number(stored)) ? Number(stored) : 0.8;
function setVolume(v: number) {
  volume = Math.max(0, Math.min(1, v));
  master.gain.setTargetAtTime(volume * volume, ctx.currentTime, 0.05);
  localStorage.setItem('tintinnabuli.volume', String(volume));
  volumeInput.value = String(volume);
}
setVolume(volume);
volumeInput.oninput = () => setVolume(Number(volumeInput.value));

/** Reverb amount for the whole ensemble: 0.5 is each instrument's own level (EnsembleOutput.setReverb). */
const storedReverb = localStorage.getItem('tintinnabuli.reverb');
function setReverb(v: number) {
  output.setReverb(v);
  localStorage.setItem('tintinnabuli.reverb', String(output.reverb));
  reverbInput.value = String(output.reverb);
}
setReverb(storedReverb !== null && Number.isFinite(Number(storedReverb)) ? Number(storedReverb) : 0.5);
reverbInput.oninput = () => setReverb(Number(reverbInput.value));

renderNext();
renderStatus();
requestAnimationFrame(frame);
