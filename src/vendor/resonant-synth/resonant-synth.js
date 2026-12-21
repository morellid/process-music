// Resonant Synth in the browser: the same C++ core as the plugin, compiled to
// WebAssembly and run in an AudioWorklet. Schedules notes, pedal and parameter
// changes in AudioContext time, sample-accurately. MIT.
//
//   import { createResonantSynth } from './resonant-synth.js';
//   const synth = await createResonantSynth(ctx, { params: { decay: 6, sympathetic: 0.5 } });
//   synth.connect(ctx.destination);
//   synth.play(60, 0.7, ctx.currentTime + 0.1, 1.5);   // note, velocity 0..1, time, duration (s)
//
// The context must be resumed from a user gesture before anything is heard.

const contexts = new WeakMap(); // AudioContext -> Promise of the loaded worklet module
const binaries = new Map(); // wasm URL -> Promise<ArrayBuffer>

function loadWorklet(context, url) {
  let p = contexts.get(context);
  if (!p) {
    p = context.audioWorklet.addModule(url);
    contexts.set(context, p);
    p.catch(() => contexts.delete(context));
  }
  return p;
}

function loadWasm(url) {
  let p = binaries.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Resonant Synth: cannot load ${url} (${r.status})`);
      return r.arrayBuffer();
    });
    binaries.set(url, p);
    p.catch(() => binaries.delete(url));
  }
  return p;
}

/**
 * Creates one instrument (one engine, its own parameters) and resolves once it is ready to play.
 * options.baseUrl: where resonant-worklet.js and resonant-synth.wasm live (default: next to this file);
 * options.wasmUrl and options.workletUrl name each file directly (for bundlers that rename assets).
 * options.params: initial values by parameter id; options.maxVoices: polyphony (1..32, default 16).
 */
export async function createResonantSynth(context, options = {}) {
  const base = new URL(options.baseUrl ?? '.', import.meta.url);
  const [wasm] = await Promise.all([
    loadWasm(String(options.wasmUrl ?? new URL('resonant-synth.wasm', base))),
    loadWorklet(context, String(options.workletUrl ?? new URL('resonant-worklet.js', base))),
  ]);
  const node = new AudioWorkletNode(context, 'resonant-synth', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { wasm, maxVoices: options.maxVoices ?? 16, params: options.params ?? {} },
  });
  const params = await new Promise((resolve, reject) => {
    node.port.onmessage = (e) => {
      if (e.data.type === 'ready') resolve(e.data.params);
      else if (e.data.type === 'error') reject(new Error(`Resonant Synth: ${e.data.message}`));
    };
  });
  node.port.onmessage = null;
  return new ResonantSynth(context, node, params);
}

export class ResonantSynth {
  constructor(context, node, params) {
    this.context = context;
    this.node = node;
    /** The parameter table (ids, names, ranges, defaults) with the current values. */
    this.params = params;
    this.nextId = 0;
  }

  /** Strike `note` (MIDI 0..127) at `velocity` (0..1) at `time` (AudioContext seconds; 0 = now). Returns its id. */
  noteOn(note, velocity, time = 0) {
    const id = this.nextId++;
    this.node.port.postMessage({ type: 'on', note, velocity, time, id });
    return id;
  }

  /** Release `note` at `time`. With an id, only if that strike is still the latest on its key. */
  noteOff(note, time = 0, id) {
    this.node.port.postMessage({ type: 'off', note, time, id });
  }

  /** Note-on now or later plus its note-off; returns a function that releases it early (at a given time). */
  play(note, velocity, time, duration) {
    const id = this.noteOn(note, velocity, time);
    if (duration !== undefined) this.noteOff(note, time + duration, id);
    return (at = 0) => this.noteOff(note, at, id);
  }

  /** Sustain pedal down or up (MIDI CC64). */
  sustain(down, time = 0) {
    this.node.port.postMessage({ type: 'sustain', down, time });
  }

  /** Set a parameter by id (see `params`), clamped to its range by the core. */
  setParam(id, value, time = 0) {
    const p = this.params.find((q) => q.id === id);
    if (!p) throw new Error(`Resonant Synth: unknown parameter ${id}`);
    p.value = Math.min(p.max, Math.max(p.min, value));
    this.node.port.postMessage({ type: 'param', id, value, time });
  }

  /** Forget every event still scheduled (notes, pedal, parameters). Sounding notes go on. */
  cancelScheduled() {
    this.node.port.postMessage({ type: 'cancel' });
  }

  /** Lift the pedal and release every note through its natural release. */
  allNotesOff(time = 0) {
    this.node.port.postMessage({ type: 'allNotesOff', time });
  }

  /** Stop safely: cancel what is scheduled and release what sounds. */
  stop() {
    this.cancelScheduled();
    this.allNotesOff();
  }

  /** Silence at once: voices, strings and reverb tail. */
  reset(time = 0) {
    this.node.port.postMessage({ type: 'reset', time });
  }

  /**
   * Resolves once the worklet has received every message sent so far. Needed only before an
   * OfflineAudioContext starts rendering, which can outrun the messages; live playback never needs it.
   */
  sync() {
    const token = Math.random();
    return new Promise((resolve) => {
      const listener = (e) => {
        if (e.data.type === 'synced' && e.data.token === token) {
          this.node.port.removeEventListener('message', listener);
          resolve();
        }
      };
      this.node.port.addEventListener('message', listener);
      this.node.port.start();
      this.node.port.postMessage({ type: 'sync', token });
    });
  }

  connect(destination) {
    return this.node.connect(destination);
  }

  disconnect() {
    this.node.disconnect();
  }
}
