// AudioWorklet processor for Resonant Synth: runs the WebAssembly core and
// applies timestamped events sample-accurately (the block is split at each
// event, as in the plugin). MIT, like the core.
//
// Loaded by resonant-synth.js; not meant to be used directly.

const MAX_FRAMES = 128;

class ResonantSynthProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const { wasm, maxVoices = 16, params = {} } = options.processorOptions ?? {};
    this.queue = []; // events sorted by time; equal times keep their arrival order
    this.latest = new Int32Array(128).fill(-1); // id of the last note-on per key
    this.ex = null;
    this.port.onmessage = (e) => this.receive(e.data);
    this.start(wasm, maxVoices, params).catch((error) => {
      this.port.postMessage({ type: 'error', message: String(error?.message ?? error) });
    });
  }

  async start(wasm, maxVoices, params) {
    const module = await WebAssembly.compile(wasm);
    // A standalone module may still import a few WASI calls on paths we never
    // take (abort): answer them with stubs.
    const imports = {};
    for (const { module: m, name, kind } of WebAssembly.Module.imports(module)) {
      if (kind !== 'function') continue;
      (imports[m] ??= {})[name] = () => 0;
    }
    const instance = await WebAssembly.instantiate(module, imports);
    const ex = instance.exports;
    ex._initialize?.();
    ex.rs_prepare(sampleRate, maxVoices);
    const text = (ptr) => {
      const bytes = new Uint8Array(ex.memory.buffer, ptr);
      let end = 0;
      while (bytes[end] !== 0) end++;
      let s = '';
      for (let i = 0; i < end; i++) s += String.fromCharCode(bytes[i]);
      return s;
    };
    const table = [];
    for (let i = 0; i < ex.rs_param_count(); i++) {
      table.push({
        id: text(ex.rs_param_id(i)), name: text(ex.rs_param_name(i)), unit: text(ex.rs_param_unit(i)),
        min: ex.rs_param_min(i), max: ex.rs_param_max(i), default: ex.rs_param_default(i), log: ex.rs_param_log(i) === 1,
      });
    }
    this.index = new Map(table.map((p, i) => [p.id, i]));
    for (const [id, value] of Object.entries(params)) {
      const i = this.index.get(id);
      if (i !== undefined) ex.rs_set_param(i, value);
    }
    this.left = new Float32Array(ex.memory.buffer, ex.rs_left(), ex.rs_max_block());
    this.right = new Float32Array(ex.memory.buffer, ex.rs_right(), ex.rs_max_block());
    this.ex = ex;
    this.port.postMessage({ type: 'ready', params: table.map((p, i) => ({ ...p, value: ex.rs_get_param(i) })) });
  }

  receive(msg) {
    if (msg.type === 'sync') {
      this.port.postMessage({ type: 'synced', token: msg.token });
      return;
    }
    if (msg.type === 'cancel') {
      // Drop everything still scheduled; what already sounds keeps sounding.
      this.queue.length = 0;
      return;
    }
    const time = msg.time ?? 0;
    // Insert after every event at the same or an earlier time.
    let i = this.queue.length;
    while (i > 0 && this.queue[i - 1].time > time) i--;
    this.queue.splice(i, 0, msg);
  }

  apply(msg) {
    const ex = this.ex;
    switch (msg.type) {
      case 'on':
        this.latest[msg.note] = msg.id ?? -1;
        ex.rs_note_on(msg.note, msg.velocity);
        break;
      case 'off':
        // A note-off belongs to one note-on: a later strike of the same key is not cut by an old off.
        if (msg.id === undefined || this.latest[msg.note] === msg.id) ex.rs_note_off(msg.note);
        break;
      case 'sustain':
        ex.rs_sustain(msg.down ? 1 : 0);
        break;
      case 'param': {
        const i = this.index.get(msg.id);
        if (i !== undefined) ex.rs_set_param(i, msg.value);
        break;
      }
      case 'allNotesOff':
        ex.rs_all_notes_off();
        this.latest.fill(-1);
        break;
      case 'reset':
        ex.rs_reset();
        this.latest.fill(-1);
        break;
    }
  }

  render(outL, outR, from, to) {
    for (let pos = from; pos < to; pos += MAX_FRAMES) {
      const n = Math.min(MAX_FRAMES, to - pos);
      this.ex.rs_process(n);
      outL.set(this.left.subarray(0, n), pos);
      outR.set(this.right.subarray(0, n), pos);
    }
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const outL = out[0];
    if (!outL) return true;
    const outR = out[1] ?? new Float32Array(outL.length);
    if (!this.ex) {
      outL.fill(0);
      outR.fill(0);
      return true;
    }
    const frames = outL.length;
    const blockEnd = currentTime + frames / sampleRate;
    let pos = 0;
    while (this.queue.length && this.queue[0].time < blockEnd) {
      const msg = this.queue.shift();
      const at = Math.min(frames, Math.max(0, Math.round((msg.time - currentTime) * sampleRate)));
      if (at > pos) {
        this.render(outL, outR, pos, at);
        pos = at;
      }
      this.apply(msg);
    }
    if (frames > pos) this.render(outL, outR, pos, frames);
    return true;
  }
}

registerProcessor('resonant-synth', ResonantSynthProcessor);
