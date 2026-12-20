// UI experiment 1: a desk of targets plus a pattern grid. Edits go through
// player.edit (heard next cycle), targets through player.steer (reached gradually).
// Importing this module builds the page and exports `desk`, the control surface for outside controllers.
import './style.css';
import { ENSEMBLE, EnsembleOutput, INSTRUMENTS, SOLO_PIANO, type InstrumentName, type Routing } from '../../../../runtime/ensemble-output';
import { ASPECTS } from '../../../../runtime/information';
import type { Command, Desk, Snapshot } from '../../control';
import { Player, type Director } from '../../../../runtime/player';
import type { Device } from '../../devices';
import { initialState, step, type PulseState } from '../../engine';
import { CHANGEABLE, DEFAULTS, MAX_BITS, PACES, TOP, paceName, defaultScope, direct, effectiveScope, force, initialForm, levelFor, type Changeable, type FormScope, type FormState } from '../../form';
import { ACCENT_SHAPES, PULSES_PER_BEAT, accentStarts, bpm, defaultPiece, defaultTargets, type Piece, type Targets } from '../../model';
import { generateScenario } from '../../scenario';
import { createVoicesView } from './voices';
import { MidiCapture } from '../../midi';
import { LiveMidi, midiAudioTime } from '../../live-midi';
import { keyName, name, sameStep, type Cell, type Step } from '../../../../runtime/theory';

// Dev: re-running this module in place would start a second player.
// Reload the page on any code update instead.
import.meta.hot?.on('vite:beforeUpdate', () => location.reload());

// Every load is a different piece: key, pattern, chords, accents and canon come from a fresh seed.
const startSeed = Math.floor(Math.random() * 1e9);
const start = generateScenario(startSeed, defaultScope.keys);
const piece: Piece = { ...defaultPiece, key: start.key, pattern: start.pattern, buildOrder: start.buildOrder, chords: start.chords };
const targets: Targets = { ...defaultTargets, key: start.key, grouping: start.grouping, canon: start.canon };

const ctx = new AudioContext();
const master = ctx.createGain();
master.connect(ctx.destination); // our own master node: room for DSP later (D8)
// Start on the piano alone: syncOrchestration then loads the ensemble, and keeps the piano if a sample library fails.
const output = new EnsembleOutput(ctx, master, SOLO_PIANO);
const player = new Player<PulseState, Piece, Targets>(ctx, output, step, initialState(piece, startSeed), piece, targets);
const midiCapture = new MidiCapture();
output.onScheduledNote = (note, voice, retriggerTime) => midiCapture.note(note, voice, retriggerTime);
player.onScheduledCycle = (time, pulsesPerMinute) => midiCapture.cycle(time, bpm(pulsesPerMinute), midiAudioTime(ctx, performance.now()));

// The form director (D5b), switchable: when on, it steers through the same command path as the desk.
const formDirector: Director<PulseState, Piece, Targets> & { form: FormState; scope: FormScope; trace: { bits: number; base: number }[] } = {
  form: initialForm(1),
  scope: defaultScope,
  trace: [],
  hear(state, events, targets, piece) {
    const d = direct(this.form, state, events, targets, piece, this.scope);
    this.form = d.form;
    this.trace = [...this.trace, { bits: d.form.info?.total ?? 0, base: d.form.baseline }].slice(-120);
    return { steer: d.steer, edit: d.edit };
  },
};
const setFormAuto = (on: boolean) => {
  if (on) formDirector.form = initialForm(Date.now() % 1e6, levelFor(player.targets));
  player.director = on ? formDirector : undefined;
};
(window as unknown as { player: typeof player }).player = player; // for inspection
const renderListeners: (() => void)[] = [];

const $ = (id: string) => document.getElementById(id)!;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e: HTMLElement = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e as HTMLElementTagNameMap[K];
}

// ---- Page layout ----------------------------------------------------------

const heading = (text: string, hint: string) => el('h2', {}, text, ' ', el('small', { textContent: hint }));
const header = el('header', {},
  el('h1', { textContent: 'Pulse' }),
  el('button', { id: 'play', textContent: 'Start' }),
  el('button', { id: 'pause', textContent: 'Pause', disabled: true }),
  el('button', { id: 'record-midi', textContent: 'Record MIDI', disabled: true }),
  el('span', { id: 'midi-status', role: 'status' }),
  el('button', { id: 'enable-midi-output', textContent: 'Enable MIDI output' }),
  el('select', { id: 'midi-output', ariaLabel: 'MIDI output port', hidden: true }),
  el('span', { id: 'midi-output-status', role: 'status' }),
  el('label', { className: 'volume' }, 'volume ', el('input', { id: 'volume', type: 'range', min: '0', max: '1', step: '0.01' })),
  el('button', { id: 'regenerate', textContent: 'New scenario', title: 'new pattern, build order, chords and key; the music morphs into it note by note' }),
  el('nav', { className: 'views' }, el('button', { id: 'view-desk', className: 'active', textContent: 'Desk' }), el('button', { id: 'view-voices', textContent: 'Voices' })),
  el('span', { id: 'status', textContent: 'stopped' }),
);
document.body.append(
  header,
  el('main', { id: 'desk-view' },
    el('section', { id: 'desk', ariaLabel: 'Targets' }),
    el('section', {},
      heading('Pattern', 'click to set a note, click again to clear; the click order is the build order'),
      el('div', { id: 'grid' }),
      el('h2', { textContent: 'Sounding' }),
      el('div', { id: 'layers' }),
      heading('Form', "information per cycle (bits) against the music's background flow; novelty per aspect"),
      el('div', { id: 'form' }),
    ),
  ),
  el('section', { id: 'voices', hidden: true, ariaLabel: 'Voices' }),
);

// ---- Desk -------------------------------------------------------------

// Controls re-read their target on every render, so changes from elsewhere (the conductor) show up.
const syncs: (() => void)[] = [];

function slider(label: string, min: number, max: number, stepBy: number, get: () => number, set: (v: number) => void, show = (v: number) => String(v)) {
  const out = el('output', { textContent: show(get()) });
  const input = el('input', { type: 'range', min: String(min), max: String(max), step: String(stepBy), value: String(get()) });
  input.oninput = () => { set(Number(input.value)); out.textContent = show(Number(input.value)); };
  syncs.push(() => { if (document.activeElement !== input) { input.value = String(get()); out.textContent = show(get()); } });
  return el('label', {}, label, input, out);
}

function select<V extends string | number>(label: string, options: [V, string][], get: () => V, set: (v: V) => void) {
  const s = el('select');
  for (const [v, text] of options) s.append(el('option', { value: String(v), textContent: text, selected: v === get() }));
  s.onchange = () => set(options[s.selectedIndex]![0]);
  syncs.push(() => { s.selectedIndex = options.findIndex(([v]) => v === get()); });
  return el('label', {}, label, s, el('output'));
}

function check(label: string, get: () => boolean, set: (v: boolean) => void) {
  const c = el('input', { type: 'checkbox', checked: get() });
  c.onchange = () => set(c.checked);
  syncs.push(() => { c.checked = get(); });
  return el('label', {}, label, c, el('output'));
}

const t = () => player.targets;
const steer = (patch: Partial<Targets>) => player.steer(patch, 'ui');
const pct = (v: number) => `${Math.round(v * 100)}%`;

// Devices are read from the targets, so changes made by the form director show up here too.
const devices = () => t().devices;
const transposeSteps = () => { const d = devices().find((x) => x.kind === 'transpose'); return d?.kind === 'transpose' ? d.steps : 0; };
const hasDevice = (kind: Device['kind']) => devices().some((d) => d.kind === kind);
const withDevice = (kind: Device['kind'], device?: Device) => steer({ devices: [...devices().filter((d) => d.kind !== kind), ...(device ? [device] : [])] });

/** A slider over the paces in bars (1/4, 1/2, 1, 2, 4), shown with their length in seconds. */
function paceSlider(label: string, get: () => number, set: (bars: number) => void) {
  const at = () => { const i = PACES.findIndex((p) => p >= get() - 1e-9); return i === -1 ? PACES.length - 1 : i; };
  return slider(label, 0, PACES.length - 1, 1, at, (i) => set(PACES[i]!),
    (i) => `${paceName(PACES[i]!)}, ${+(PACES[i]! * secondsPerCycle()).toFixed(1)} s`);
}

const group = (legend: string, ...children: Node[]) => el('fieldset', {}, el('legend', { textContent: legend }), ...children);

// Orchestration is a target (part of the form, D5b): every change goes through steer and is heard by the
// listener; the output follows the targets once the instruments have loaded (see syncOrchestration).
function routingControls() {
  const names = Object.keys(INSTRUMENTS) as InstrumentName[];
  const layers = Object.keys(SOLO_PIANO);
  const preset = (label: string, routing: Routing) => {
    const b = el('button', { textContent: label });
    b.onclick = () => steer({ orchestration: { ...routing } });
    return b;
  };
  return group('instruments',
    el('label', {}, 'preset', el('span', {}, preset('solo piano', SOLO_PIANO), ' ', preset('ensemble', ENSEMBLE)), el('output')),
    ...layers.map((layer) => select(layer, names.map((n) => [n, INSTRUMENTS[n].label] as [InstrumentName, string]),
      () => t().orchestration[layer] ?? 'piano', (name) => steer({ orchestration: { ...t().orchestration, [layer]: name } }))),
  );
}

let routing = '';
/** Make the output play the orchestration in the targets (loads new instruments first). */
async function syncOrchestration() {
  const wanted = JSON.stringify(player.targets.orchestration);
  if (wanted === routing || wanted === JSON.stringify(output.routing)) { routing = wanted; return; }
  routing = wanted;
  try {
    await output.route(player.targets.orchestration);
  } catch (error) {
    $('status').textContent = `could not load instruments (${String(error)}); kept the previous ones`;
  }
}

// ---- Form guidance ------------------------------------------------------

const scope = () => formDirector.scope;
const setScope = (patch: Partial<FormScope>) => { formDirector.scope = { ...formDirector.scope, ...patch }; render(player.state); };
const modulation = () => scope().modulation ?? { periodMin: 0, bits: 0, pace: 0, ceiling: 0 };
const setModulation = (patch: Partial<NonNullable<FormScope['modulation']>>) => setScope({ modulation: { ...modulation(), ...patch } });
const secondsPerCycle = () => (60 / player.state.tempo) * player.piece.cycleLength; // at the sounding tempo
const KEY_OPTIONS = Array.from({ length: 11 }, (_, i) => [i - 4, keyName(i - 4)] as [number, string]);

/** A select without its own label row, for compact pairs. */
function bare<V extends string | number>(options: [V, string][], get: () => V, set: (v: V) => void) {
  const s = el('select');
  for (const [v, text] of options) s.append(el('option', { value: String(v), textContent: text, selected: v === get() }));
  s.onchange = () => set(options[s.selectedIndex]![0]);
  syncs.push(() => { s.selectedIndex = options.findIndex(([v]) => v === get()); });
  return s;
}

function toggles<V extends string>(label: string, options: V[], get: () => V[], set: (v: V[]) => void) {
  const box = el('span', { className: 'toggles' });
  for (const o of options) {
    const c = el('input', { type: 'checkbox', checked: get().includes(o) });
    c.onchange = () => {
      const next = c.checked ? [...get(), o] : get().filter((x) => x !== o);
      if (next.length) set(next); else c.checked = true; // at least one
    };
    syncs.push(() => { c.checked = get().includes(o); });
    box.append(el('label', { className: 'toggle' }, c, o));
  }
  return el('div', { className: 'row' }, el('span', { className: 'row-label', textContent: label }), box);
}

function buttons(...items: [string, string, () => void][]) {
  return el('div', { className: 'buttons' }, ...items.map(([text, title, onclick]) => {
    const b = el('button', { textContent: text, title });
    b.onclick = onclick;
    return b;
  }));
}

const forcePhase = (phase: 'build' | 'release' | 'turn') => {
  if (player.director !== formDirector) setFormAuto(true);
  formDirector.form = force(formDirector.form, phase, scope());
  render(player.state);
};

$('desk').append(
  group('form',
    check('auto', () => player.director === formDirector, setFormAuto),
    buttons(
      ['climax', 'build up to the ceiling now', () => forcePhase('build')],
      ['release', 'start coming down now', () => forcePhase('release')],
      ['turn', 'change something now', () => forcePhase('turn')],
    ),
    slider('ceiling', 2, TOP, 1, () => scope().maxLevel ?? TOP, (v) => setScope({ maxLevel: v }), (v) => `rung ${v + 1}${v >= 7 ? '' : ' (no pulse)'}`),
    slider('valley', 0, 6, 1, () => scope().valley ?? DEFAULTS.valley, (v) => setScope({ valley: v }), (v) => `rung ${v + 1}`),
  ),
  group('novelty',
    // In bits: how much news one change brings (the director learns what each kind of change costs).
    slider('bits per change', 2, MAX_BITS, 1, () => scope().budgetBits ?? DEFAULTS.budgetBits, (v) => setScope({ budgetBits: v }), (v) => `${v} bits`),
    // Pace in bars: how often news may come, and how fast the engine moves (stage dwell follows it).
    paceSlider('pace', () => scope().quietCycles ?? DEFAULTS.quietCycles, (v) => { steer({ stageDwell: v }); setScope({ quietCycles: v }); }),
    slider('modulation reach', 1, 3, 1, () => scope().reach ?? DEFAULTS.reach, (v) => setScope({ reach: v }), (v) => `${v} fifth${v > 1 ? 's' : ''}`),
    el('div', { className: 'row' }, el('span', { className: 'row-label', textContent: 'keys' }), el('span', { className: 'pair' },
      bare(KEY_OPTIONS, () => scope().keys[0], (lo) => setScope({ keys: [Math.min(lo, scope().keys[1]), scope().keys[1]] })), ' to ',
      bare(KEY_OPTIONS, () => scope().keys[1], (hi) => setScope({ keys: [scope().keys[0], Math.max(hi, scope().keys[0])] })))),
    toggles('turns may change', CHANGEABLE, () => scope().aspects, (aspects) => setScope({ aspects: aspects as Changeable[] })),
    toggles('timbre uses', Object.keys(INSTRUMENTS) as InstrumentName[], () => scope().instruments ?? (Object.keys(INSTRUMENTS) as InstrumentName[]),
      (instruments) => setScope({ instruments })),
  ),
  group('slow modulation of the form',
    slider('period', 0, 30, 1, () => modulation().periodMin, (v) => setModulation({ periodMin: v }), (v) => (v ? `${v} min` : 'off')),
    slider('on bits', 0, 1, 0.05, () => modulation().bits, (v) => setModulation({ bits: v }), pct),
    slider('on pace', 0, 1, 0.05, () => modulation().pace, (v) => setModulation({ pace: v }), pct),
    slider('on ceiling', 0, 1, 0.05, () => modulation().ceiling, (v) => setModulation({ ceiling: v }), pct),
  ),
  group('texture',
    slider('density', 0, 1, 0.05, () => t().density, (v) => steer({ density: v }), pct),
    slider('pulse voices', 0, 4, 1, () => t().pulseVoices, (v) => steer({ pulseVoices: v })),
    slider('breath', 0, 4, 1, () => t().breath, (v) => steer({ breath: v })),
    slider('3rds below', 0, 1, 0.05, () => t().doubling, (v) => steer({ doubling: v }), pct),
    select('accents', [
      ...([[2, '6 x 2'], [3, '4 x 3'], [4, '3 x 4'], [6, '2 x 6']] as const).map(([g, label]) => [String(g), label] as [string, string]),
      ...ACCENT_SHAPES.map((shape) => [shape.join('+'), shape.join(' + ')] as [string, string]),
    ], () => (t().accentGroups?.length ? t().accentGroups!.join('+') : String(t().grouping)), (v) => steer(v.includes('+')
      ? { accentGroups: v.split('+').map(Number) }
      : { grouping: Number(v) as Targets['grouping'], accentGroups: undefined })),
  ),
  group('canon',
    check('on', () => t().canon.on, (on) => steer({ canon: { ...t().canon, on } })),
    slider('offset', 1, 11, 1, () => t().canon.offset, (offset) => steer({ canon: { ...t().canon, offset } }), (v) => `${v} p`),
    select('interval', [[0, 'unison'], [2, '3rd up'], [4, '5th up'], [5, '6th up'], [-2, '3rd down']], () => t().canon.interval, (interval) => steer({ canon: { ...t().canon, interval } })),
  ),
  group('pitch',
    select('key', Array.from({ length: 11 }, (_, i) => [i - 4, keyName(i - 4)] as [number, string]), () => t().key, (key) => steer({ key })),
    slider('transpose', -3, 3, 1, transposeSteps, (v) => withDevice('transpose', v ? { kind: 'transpose', steps: v } : undefined)),
    check('inversion', () => hasDevice('invert'), (v) => withDevice('invert', v ? { kind: 'invert', axis: { letter: 2, octave: 5 } } : undefined)),
    check('retrograde', () => hasDevice('retrograde'), (v) => withDevice('retrograde', v ? { kind: 'retrograde' } : undefined)),
  ),
  group('pace',
    // The composer's tempo: the form may move up to 15% around it, rarely, and always gradually.
    slider('tempo', 60, 180, 1, () => Math.round(bpm(t().tempo)), (v) => { steer({ tempo: v * PULSES_PER_BEAT }); setScope({ tempo: v * PULSES_PER_BEAT }); },
      (v) => `${v} bpm${Math.round(bpm(player.state.tempo)) !== v ? ` (now ${Math.round(bpm(player.state.tempo))})` : ''}`),
    paceSlider('stage dwell', () => t().stageDwell, (v) => steer({ stageDwell: v })),
    slider('chord dwell', 2, 16, 1, () => t().chordDwell, (v) => steer({ chordDwell: v }), (v) => `${v} cy`),
  ),
  routingControls(),
);

// ---- Pattern grid -------------------------------------------------------

const ROWS: Step[] = Array.from({ length: 11 }, (_, i) => 43 - i).map((n) => ({ letter: n % 7, octave: Math.floor(n / 7) }));

function editCell(col: number, pitch: Step) {
  const { pattern, buildOrder } = player.piece;
  const clearing = sameStep(pattern[col] ?? null, pitch);
  const next: Cell[] = pattern.map((c, i) => (i === col ? (clearing ? null : pitch) : c));
  const order = clearing ? buildOrder.filter((i) => i !== col) : buildOrder.includes(col) ? buildOrder : [...buildOrder, col];
  player.edit({ pattern: next, buildOrder: order }, 'ui');
  render(player.state);
}

function renderGrid(state: PulseState) {
  const { pattern, buildOrder, cycleLength } = player.piece;
  const key = state.key;
  const grid = el('div', { className: 'grid' });
  const beats = accentStarts(player.targets, cycleLength);
  grid.style.setProperty('--cols', String(cycleLength));
  for (const pitch of ROWS) {
    grid.append(el('span', { className: 'row-label', textContent: name(pitch, key) }));
    for (let col = 0; col < cycleLength; col++) {
      const composed = sameStep(pattern[col] ?? null, pitch);
      const sounding = sameStep(state.pattern[col] ?? null, pitch);
      const cell = el('div', {
        className: `cell${sounding ? ' on' : composed ? ' goal' : ''}${beats[col] ? ' beat' : ''}`,
        textContent: composed ? String(buildOrder.indexOf(col) + 1) : '',
        title: `${name(pitch, key)}, pulse ${col + 1}`,
      });
      cell.onclick = () => editCell(col, pitch);
      grid.append(cell);
    }
  }
  $('grid').replaceChildren(grid);
}

function renderLayers(state: PulseState) {
  const L = player.piece.cycleLength;
  const row = (label: string, cells: Cell[]) => {
    const r = el('div', { className: 'layer' }, el('span', { className: 'name', textContent: label }));
    r.style.setProperty('--cols', String(L));
    cells.forEach((c, i) => r.append(el('span', { className: state.accents[i] ? 'accent' : '', textContent: c ? name(c, state.key) : '' })));
    return r;
  };
  const canon = Array.from({ length: L }, (_, p) => state.canon[(p - state.canonOffset + L) % L] ?? null);
  const chord = [...state.chord, ...Array<Cell>(L - state.chord.length).fill(null)];
  $('layers').replaceChildren(
    row('pattern', state.pattern), row('canon', canon), row('3rds', state.doubling),
    row(`chord ${state.chordIndex + 1}/${player.piece.chords.length}`, chord),
  );
}

function renderForm() {
  if (player.director !== formDirector) {
    $('form').replaceChildren(el('div', { className: 'muted', textContent: 'off: steer by hand, or switch form to auto' }));
    return;
  }
  const f = formDirector.form;
  const W = 480, H = 60, trace = formDirector.trace;
  const max = Math.max(20, ...trace.map((p) => p.bits));
  const line = (get: (p: { bits: number; base: number }) => number) =>
    trace.map((p, i) => `${(i / 119) * W},${H - (get(p) / max) * H}`).join(' ');
  const svg = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><polyline points="${line((p) => p.base)}" fill="none" stroke="#c9d6dd" stroke-width="2"/><polyline points="${line((p) => p.bits)}" fill="none" stroke="#2f4b5c" stroke-width="1.2"/></svg>`;
  const aspects = el('div', { className: 'aspects' });
  for (const a of ASPECTS) {
    const v = f.noveltyEma[a];
    const bar = el('div', { className: 'bar' });
    bar.style.width = `${Math.round(Math.min(1, v * 2) * 200)}px`;
    aspects.append(el('span', { className: 'muted', textContent: a }), el('div', {}, bar), el('span', { className: 'muted', textContent: v.toFixed(2) }));
  }
  const phase = el('div', { className: 'phase' });
  phase.innerHTML = `<b>${f.phase}</b> . rung ${f.level + 1} of peak ${f.peak + 1} . arc ${f.arc}${f.lastTurn ? ` . last turn: ${f.lastTurn}` : ''}`;
  const now = effectiveScope(scope(), (f.heard * secondsPerCycle()) / 60);
  const last = f.lastChange ? ` . last change: planned ${Math.round(f.lastChange.planned)}, measured ${Math.round(f.lastChange.measured)} bits` : '';
  const costs = Object.entries(f.cost).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ');
  const params = el('div', { className: 'muted', textContent: `now: ${Math.round(now.budgetBits)} bits per change, pace ${paceName(now.quietCycles)}, ceiling rung ${now.ceiling + 1}${last}` });
  const learned = el('div', { className: 'muted', textContent: `learned cost (bits): ${costs}` });
  const chart = el('div');
  chart.innerHTML = svg;
  $('form').replaceChildren(phase, params, learned, chart, aspects);
}

function render(state: PulseState) {
  for (const sync of syncs) sync();
  void syncOrchestration();
  renderGrid(state);
  renderLayers(state);
  renderForm();
  $('pause').textContent = player.paused ? 'Resume' : 'Pause';
  ($('pause') as HTMLButtonElement).disabled = !player.playing;
  syncMidiButton();
  $('status').textContent = player.paused ? 'paused' : player.playing
    ? `${keyName(state.key)} . cycle ${state.cycle} . pulse ${state.pulseVoices} . breath ${state.breathDepth} . ${player.decisions.length} decisions`
    : 'stopped';
  for (const listener of renderListeners) listener();
}

async function play() {
  if (player.paused) return resume();
  $('status').textContent = 'loading instruments...';
  try {
    await player.start();
  } catch (error) {
    $('status').textContent = `could not start (${String(error)})`;
    throw error;
  }
  $('play').textContent = 'Stop';
  render(player.state);
}

function stop() {
  suspendLiveMidi();
  if (midiCapture.recording) finishMidiCapture();
  midiCapture.clear();
  player.stop();
  $('play').textContent = 'Start';
  render(player.state);
}

async function pause() {
  pausePending = true;
  suspendLiveMidi();
  try {
    const paused = await player.pause();
    render(player.state);
    if (!paused) throw new Error('nothing is playing');
  } finally {
    pausePending = false;
  }
}

async function resume() {
  await player.resume();
  render(player.state);
}


let midiDownload: Uint8Array<ArrayBuffer> | undefined;
const recordMidi = $('record-midi') as HTMLButtonElement;
const midiStatus = $('midi-status');

function syncMidiButton() {
  recordMidi.textContent = midiCapture.recording ? 'Stop & download MIDI' : midiDownload ? 'Download MIDI' : 'Record MIDI';
  recordMidi.disabled = !midiCapture.recording && !midiDownload && (!player.playing || player.paused);
}

function finishMidiCapture() {
  midiDownload = midiCapture.stop(ctx.currentTime, bpm(player.piece.pulsesPerMinute));
  midiStatus.textContent = midiDownload ? 'MIDI ready' : 'No notes recorded';
}

recordMidi.onclick = () => {
  if (midiCapture.recording) finishMidiCapture();
  else if (!midiDownload) {
    midiCapture.start(ctx.currentTime);
    midiStatus.textContent = 'Recording MIDI…';
  }
  if (midiDownload) {
    const url = URL.createObjectURL(new Blob([midiDownload], { type: 'audio/midi' }));
    el('a', { href: url, download: 'pulse.mid' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    midiDownload = undefined;
    midiStatus.textContent = 'MIDI downloaded';
  }
  syncMidiButton();
};

const liveMidi = new LiveMidi();
const enableMidi = $('enable-midi-output') as HTMLButtonElement;
const portPicker = $('midi-output') as HTMLSelectElement;
const outputStatus = $('midi-output-status');
let midiAccess: MIDIAccess | undefined;
let midiPort: MIDIOutput | undefined;
let midiPortRequest = 0;
let pausePending = false;
let midiWake: number | undefined;

function suspendLiveMidi() {
  window.clearTimeout(midiWake);
  liveMidi.suspend();
}

function selectMidiPort(port: MIDIOutput | undefined, status: string) {
  window.clearTimeout(midiWake);
  liveMidi.select(undefined);
  midiPort = port;
  ++midiPortRequest;
  portPicker.value = port?.id ?? '';
  outputStatus.textContent = status;
}

function refreshMidiPorts() {
  const ports: MIDIOutput[] = [];
  midiAccess?.outputs.forEach((port) => { if (port.state === 'connected') ports.push(port); });
  portPicker.replaceChildren(el('option', { value: '', textContent: 'Choose MIDI output' }),
    ...ports.map((p) => el('option', { value: p.id, textContent: p.name || p.id })),
  );
  portPicker.disabled = ports.length === 0;
  if (midiPort && !ports.includes(midiPort)) selectMidiPort(undefined, 'MIDI output disconnected');
  else if (!midiPort) outputStatus.textContent = ports.length ? 'Select a port to send MIDI' : 'No MIDI outputs detected';
  portPicker.value = midiPort?.id ?? '';
}

function pumpLiveMidi() {
  window.clearTimeout(midiWake);
  if (midiPort?.connection !== 'open' || !player.playing || pausePending || ctx.state !== 'running') return;
  const now = midiAudioTime(ctx, performance.now());
  try {
    liveMidi.resume(now);
    const delay = liveMidi.pump(midiCapture.scheduledNotes, now);
    if (delay !== undefined) midiWake = window.setTimeout(pumpLiveMidi, Math.max(1, delay));
  } catch {
    selectMidiPort(undefined, 'MIDI output unavailable. Select a port to retry.');
  }
}
player.onTick = pumpLiveMidi;
ctx.addEventListener('statechange', () => { if (ctx.state !== 'running') suspendLiveMidi(); });
window.addEventListener('pagehide', () => selectMidiPort(undefined, ''));

enableMidi.onclick = async () => {
  if (midiAccess) {
    midiAccess.removeEventListener('statechange', refreshMidiPorts);
    selectMidiPort(undefined, '');
    midiAccess = undefined;
    portPicker.hidden = true;
    enableMidi.textContent = 'Enable MIDI output';
  } else if (typeof navigator.requestMIDIAccess !== 'function') {
    outputStatus.textContent = 'Web MIDI output is not available in this browser';
  } else {
    enableMidi.disabled = true;
    try {
      midiAccess = await navigator.requestMIDIAccess({ sysex: false });
      midiAccess.addEventListener('statechange', refreshMidiPorts);
      portPicker.hidden = false;
      refreshMidiPorts();
      enableMidi.textContent = 'Disable MIDI output';
    } catch {
      outputStatus.textContent = 'MIDI access denied or unavailable';
    } finally {
      enableMidi.disabled = false;
    }
  }
};
portPicker.onchange = async () => {
  const port = portPicker.value ? midiAccess?.outputs.get(portPicker.value) : undefined;
  const name = port?.name || port?.id;
  selectMidiPort(port, port ? 'Opening ' + name : 'Select a port to send MIDI');
  if (!port) return;
  const request = midiPortRequest;
  try {
    // Implicit open would let Chromium enqueue messages even when send() has no deadline.
    await port.open();
    if (request !== midiPortRequest) return;
    if (port.state !== 'connected' || port.connection !== 'open') throw new Error('MIDI output unavailable');
    liveMidi.select(port);
    outputStatus.textContent = 'MIDI output: ' + name;
    pumpLiveMidi();
  } catch {
    if (request === midiPortRequest) selectMidiPort(undefined, 'MIDI output unavailable. Select a port to retry.');
  }
};

/** Master volume, 0..1, on our own master node (perceptually: squared). */
const stored = Number(localStorage.getItem('pulse.volume'));
let volume = localStorage.getItem('pulse.volume') !== null && Number.isFinite(stored) ? stored : 0.8;
function setVolume(v: number) {
  volume = Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : volume;
  master.gain.setTargetAtTime(volume * volume, ctx.currentTime, 0.05);
  localStorage.setItem('pulse.volume', String(volume));
  ($('volume') as HTMLInputElement).value = String(volume);
}
setVolume(volume);
$('volume').oninput = () => setVolume(Number(($('volume') as HTMLInputElement).value));

$('play').onclick = () => (player.playing ? stop() : play().catch(() => {}));
$('pause').onclick = () => void (player.paused ? resume() : pause().catch(() => {}));

/** A new scenario: pattern, build order, chords and key. Piece edits, so the engine morphs into it note by note. */
function regenerate() {
  const seed = Math.floor(Math.random() * 1e9);
  const scenario = generateScenario(seed, formDirector.scope.keys);
  player.edit({ pattern: scenario.pattern, buildOrder: scenario.buildOrder, chords: scenario.chords }, 'scenario');
  player.steer({ key: scenario.key, devices: [], grouping: scenario.grouping, accentGroups: undefined, canon: { ...scenario.canon, on: player.targets.canon.on } }, 'scenario');
  if (player.director === formDirector) formDirector.form = initialForm(seed, levelFor(player.targets));
  render(player.state);
}
$('regenerate').onclick = regenerate;

// ---- Control surface: outside controllers use the same command path as the UI ----

function snapshot(): Snapshot {
  const f = formDirector.form;
  const st = player.state;
  return {
    playing: player.playing,
    paused: player.paused,
    volume,
    cycle: st.cycle,
    secondsPerCycle: secondsPerCycle(),
    key: st.key,
    chord: { index: st.chordIndex, count: player.piece.chords.length },
    targets: player.targets,
    form: { auto: player.director === formDirector, phase: f.phase, level: f.level, peak: f.peak, arc: f.arc, lastTurn: f.lastTurn, scope: formDirector.scope },
    routing: output.routing,
    recent: player.decisions.slice(-8),
  };
}

async function apply(c: Command) {
  switch (c.type) {
    case 'steer': {
      const { canon, ...rest } = c.patch;
      // A regular grouping from outside replaces additive accents, unless the patch sets those too.
      const accents = rest.grouping !== undefined && !('accentGroups' in rest) ? { accentGroups: undefined } : {};
      player.steer({ ...rest, ...accents, ...(canon && { canon: { ...player.targets.canon, ...canon } }) }, 'conductor');
      break;
    }
    case 'form':
      if (c.scope) formDirector.scope = c.scope;
      if (c.auto !== undefined) setFormAuto(c.auto);
      if (c.force) forcePhase(c.force);
      break;
    case 'instruments':
      player.steer({ orchestration: c.routing }, 'conductor');
      routing = JSON.stringify(c.routing);
      await output.route(c.routing); // answer once loaded
      break;
    case 'transport':
      if (c.action === 'stop') stop();
      else if (c.action === 'pause') await pause();
      // Browsers only allow audio after the user has interacted with the page.
      else if (!navigator.userActivation.hasBeenActive) throw new Error('the browser blocks audio until the user clicks the page once: ask them to press Start');
      else await play();
      break;
    case 'volume': setVolume(c.value); break;
  }
  render(player.state);
}

export const desk: Desk = {
  apply,
  snapshot,
  onRender: (listener) => void renderListeners.push(listener),
  header,
};

player.onCycle = (state) => render(state);

// ---- Views: the desk, or every voice live --------------------------------
const voices = createVoicesView($('voices'), ctx, () => output.routing);
player.onNote = (note) => voices.add(note);
function showView(view: 'desk' | 'voices') {
  $('desk-view').hidden = view !== 'desk';
  voices.show(view === 'voices');
  $('view-desk').classList.toggle('active', view === 'desk');
  $('view-voices').classList.toggle('active', view === 'voices');
}
$('view-desk').onclick = () => showView('desk');
$('view-voices').onclick = () => showView('voices');

setFormAuto(true); // the form is on from the start: press Start and it builds, sustains, releases and turns by itself
render(player.state);
