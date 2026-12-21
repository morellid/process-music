// Resonant Synth for the browser: the same C++ core as the plugin, compiled to
// WebAssembly and run in an AudioWorklet. No server, no samples. MIT licence.
//
//   import { createResonantSynth } from './resonant-synth.js';
//   const ctx = new AudioContext();               // create or resume it on a user gesture
//   const synth = await createResonantSynth(ctx);
//   synth.connect(ctx.destination);
//   synth.play(60, 0.7, 0.5, ctx.currentTime + 0.1);   // note, velocity, duration, when
//   synth.setParam('reverb_mix', 0.4);
//
// Times are AudioContext seconds (ctx.currentTime). Omit a time to act at once.

const here = (file) => new URL(file, import.meta.url);

/**
 * @param {BaseAudioContext} context
 * @param {{wasmUrl?: string|URL, processorUrl?: string|URL, maxVoices?: number,
 *          params?: Record<string, number>}} [options]
 */
export async function createResonantSynth(context, options = {}) {
  const {
    wasmUrl = here('./resonant.wasm'),
    processorUrl = here('./resonant-processor.js'),
    maxVoices = 16,
    params = {},
  } = options;
  const [, wasm] = await Promise.all([
    context.audioWorklet.addModule(processorUrl),
    fetch(wasmUrl).then((r) => {
      if (!r.ok) throw new Error(`resonant-synth: cannot load ${wasmUrl} (${r.status})`);
      return r.arrayBuffer();
    }),
  ]);
  const node = new AudioWorkletNode(context, 'resonant-synth', {
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
    processorOptions: { wasm, maxVoices, params },
  });
  const ready = await new Promise((resolve, reject) => {
    node.onprocessorerror = () => reject(new Error('resonant-synth: the audio processor failed to start'));
    node.port.onmessage = (e) => {
      if (e.data.type === 'ready') resolve(e.data);
    };
  });
  return new ResonantSynth(context, node, ready.params, maxVoices);
}

export class ResonantSynth {
  constructor(context, node, params, maxVoices) {
    this.context = context;
    this.node = node;
    /** Parameter table, generated from core/include/resonant/params.h. */
    this.params = params;
    this.maxVoices = maxVoices;
    this.activeVoices = 0;
    /** Called with the number of sounding voices whenever it changes. */
    this.onvoices = null;
    this.values = Object.fromEntries(params.map((p) => [p.id, p.default]));
    this.byId = new Map(params.map((p) => [p.id, p]));
    this.syncs = new Map();
    this.syncId = 0;
    this.strikes = 0;
    node.port.onmessage = (e) => {
      if (e.data.type === 'voices') {
        this.activeVoices = e.data.voices;
        if (this.onvoices) this.onvoices(e.data.voices);
      } else if (e.data.type === 'synced') {
        this.syncs.get(e.data.id)?.();
        this.syncs.delete(e.data.id);
      }
    };
  }

  connect(destination) { return this.node.connect(destination); }
  disconnect() { this.node.disconnect(); }

  /** Strike a note (MIDI number 0..127, velocity 0..1). */
  noteOn(note, velocity = 0.8, time) {
    this.#send([{ kind: 'on', note, velocity: clamp(velocity, 0, 1), time }]);
  }

  /** Release a note: its tail decays with the Release time. */
  noteOff(note, time) {
    this.#send([{ kind: 'off', note, time }]);
  }

  /**
   * noteOn at `time`, noteOff `duration` seconds later. That note-off ends only this strike: if the same key is
   * struck again before it, the later note keeps sounding. Returns a function that releases this strike early.
   */
  play(note, velocity = 0.8, duration = 0.5, time = this.context.currentTime) {
    const strike = this.strikes++;
    this.#send([
      { kind: 'on', note, velocity: clamp(velocity, 0, 1), time, strike },
      { kind: 'off', note, time: time + duration, strike },
    ]);
    return (at) => this.#send([{ kind: 'off', note, time: at, strike }]);
  }

  /** Sustain pedal (MIDI CC64): while down, released notes ring on and the sympathetic strings are free. */
  sustain(down, time) {
    this.#send([{ kind: 'sustain', down: Boolean(down), time }]);
  }

  /** Several events in one message: [{kind:'on'|'off'|'param'|'alloff'|'sustain', note, velocity, id, value, down, time}]. */
  schedule(events) { this.#send(events); }

  /** Set a parameter by its id (see `params`); the value is clamped to its range. */
  setParam(id, value, time) {
    const spec = this.byId.get(id);
    if (!spec) throw new Error(`resonant-synth: unknown parameter "${id}"`);
    const v = clamp(Number(value), spec.min, spec.max);
    this.values[id] = v;
    this.#send([{ kind: 'param', id, value: v, time }]);
  }

  /** Last value set from this side (scheduled values count once sent). */
  getParam(id) { return this.values[id]; }

  /** Lift the pedal and release every sounding note: tails ring out naturally. */
  allNotesOff(time) { this.#send([{ kind: 'alloff', time }]); }

  /** Forget events scheduled and not yet played; what sounds keeps sounding. */
  cancelScheduled() { this.node.port.postMessage({ type: 'cancel' }); }

  /** Forget scheduled events and silence everything now, reverb tail included. */
  panic() { this.node.port.postMessage({ type: 'panic' }); }

  /** Resolves once the audio thread has received everything sent so far
   *  (useful before OfflineAudioContext.startRendering()). */
  sync() {
    const id = ++this.syncId;
    return new Promise((resolve) => {
      this.syncs.set(id, resolve);
      this.node.port.postMessage({ type: 'sync', id });
    });
  }

  dispose() {
    this.node.port.postMessage({ type: 'dispose' });
    this.node.disconnect();
  }

  #send(events) { this.node.port.postMessage({ type: 'events', events }); }
}

function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }
