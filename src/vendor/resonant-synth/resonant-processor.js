// AudioWorklet processor for Resonant Synth. Runs the C++ core (resonant.wasm)
// on the audio thread. Events arrive from the main thread with a time in
// AudioContext seconds; each render quantum is split at every event inside it,
// so notes and parameter changes land on the exact sample, as in the render CLI.
// MIT licence.

// Offs before ons at the same instant, as in the render CLI; a pedal-up counts as an off, a pedal-down as an on.
const KIND_ORDER = { off: 0, alloff: 0, param: 1, on: 2 };
const order = (ev) => (ev.kind === 'sustain' ? (ev.down ? 2 : 0) : KIND_ORDER[ev.kind] ?? 1);

class ResonantProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { wasm, maxVoices = 16, params = {} } = options.processorOptions;
    const module = wasm instanceof WebAssembly.Module ? wasm : new WebAssembly.Module(wasm);
    this.ex = new WebAssembly.Instance(module, {}).exports;
    this.ex._initialize();
    this.ex.rs_prepare(sampleRate, maxVoices);

    const memory = new Uint8Array(this.ex.memory.buffer);
    const cstr = (ptr) => {
      let end = ptr;
      while (memory[end]) end++;
      return String.fromCharCode(...memory.subarray(ptr, end)); // ASCII; no TextDecoder in worklets
    };
    this.paramIndex = new Map();
    const specs = [];
    for (let i = 0; i < this.ex.rs_param_count(); i++) {
      const spec = {
        id: cstr(this.ex.rs_param_id(i)),
        name: cstr(this.ex.rs_param_name(i)),
        unit: cstr(this.ex.rs_param_unit(i)),
        min: this.ex.rs_param_min(i),
        max: this.ex.rs_param_max(i),
        default: this.ex.rs_param_default(i),
        log: this.ex.rs_param_log(i) === 1,
      };
      specs.push(spec);
      this.paramIndex.set(spec.id, i);
    }
    for (const [id, v] of Object.entries(params)) this.setParam(id, v);

    this.left = new Float32Array(this.ex.memory.buffer, this.ex.rs_out_left(), this.ex.rs_max_block());
    this.right = new Float32Array(this.ex.memory.buffer, this.ex.rs_out_right(), this.ex.rs_max_block());
    this.queue = []; // sorted by frame, then KIND_ORDER, then arrival
    this.latest = new Float64Array(128).fill(-1); // last tagged strike per key
    this.seq = 0;
    this.lastVoices = -1;
    this.alive = true;

    this.port.onmessage = (e) => this.onMessage(e.data);
    this.port.postMessage({ type: 'ready', params: specs, sampleRate });
  }

  setParam(id, value) {
    const i = this.paramIndex.get(id);
    if (i !== undefined && Number.isFinite(value)) this.ex.rs_set_param(i, value);
  }

  onMessage(msg) {
    switch (msg.type) {
      case 'events':
        for (const ev of msg.events) this.enqueue(ev);
        break;
      case 'cancel': // drop everything scheduled, keep what is sounding
        this.queue.length = 0;
        break;
      case 'panic': // drop everything scheduled and silence now
        this.queue.length = 0;
        this.ex.rs_reset();
        break;
      case 'sync': // every message sent before this one has been applied to the queue
        this.port.postMessage({ type: 'synced', id: msg.id });
        break;
      case 'dispose':
        this.queue.length = 0;
        this.alive = false;
        break;
    }
  }

  enqueue(ev) {
    // No time (or a time already past) means: at the start of the next quantum.
    // floor, like the render CLI, so both place an event on the same sample.
    const frame = Number.isFinite(ev.time) ? Math.floor(ev.time * sampleRate) : -1;
    const item = { frame, order: order(ev), seq: this.seq++, ev };
    const q = this.queue;
    let lo = 0, hi = q.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const m = q[mid];
      if (m.frame < frame || (m.frame === frame && m.order <= item.order)) lo = mid + 1;
      else hi = mid;
    }
    q.splice(lo, 0, item);
  }

  apply(ev) {
    switch (ev.kind) {
      case 'on':
        if (ev.strike !== undefined) this.latest[ev.note & 127] = ev.strike;
        this.ex.rs_note_on(ev.note | 0, ev.velocity);
        break;
      case 'off':
        // A note-off tagged with its strike only ends that strike: a later strike of the same key is not cut.
        if (ev.strike === undefined || this.latest[ev.note & 127] === ev.strike) this.ex.rs_note_off(ev.note | 0);
        break;
      case 'sustain': this.ex.rs_sustain(ev.down ? 1 : 0); break;
      case 'alloff': this.ex.rs_all_notes_off(); break;
      case 'param': this.setParam(ev.id, ev.value); break;
    }
  }

  render(outL, outR, from, to) {
    if (to <= from) return;
    this.ex.rs_process(to - from);
    outL.set(this.left.subarray(0, to - from), from);
    if (outR) outR.set(this.right.subarray(0, to - from), from);
  }

  process(_inputs, outputs) {
    if (!this.alive) return false;
    const out = outputs[0];
    const outL = out[0];
    const outR = out.length > 1 ? out[1] : null;
    const n = outL.length;
    const end = currentFrame + n;
    let pos = 0;
    let consumed = 0;
    const q = this.queue;
    while (consumed < q.length && q[consumed].frame < end) {
      const at = Math.max(0, q[consumed].frame - currentFrame);
      this.render(outL, outR, pos, at);
      pos = Math.max(pos, at);
      this.apply(q[consumed].ev);
      consumed++;
    }
    if (consumed) q.splice(0, consumed);
    this.render(outL, outR, pos, n);

    const voices = this.ex.rs_active_voices();
    if (voices !== this.lastVoices) {
      this.lastVoices = voices;
      this.port.postMessage({ type: 'voices', voices });
    }
    return true;
  }
}

registerProcessor('resonant-synth', ResonantProcessor);
