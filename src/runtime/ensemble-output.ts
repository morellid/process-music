import { Mallet, Reverb, Sampler, Scheduler, SplendidGrandPiano } from 'smplr';
import type { Output, ScheduledNote } from './types';
import { vcslPreset } from './vcsl-crossfade';
import { INSTRUMENTS, type InstrumentName, type Routing } from './routing';
import { resonantInstrument, type ResonantInstrument } from './resonant-output';
import { decayFor, ownReverb, sendGain, type Room } from './reverb';
import type { ParamSpec } from '../vendor/resonant-synth/resonant-synth.js';

export { ENSEMBLE, INSTRUMENTS, SAMPLED, SOLO_PIANO, type InstrumentName, type Routing } from './routing';

/** What a layer plays on: a smplr instrument, or a Resonant Synth (which also has a pedal). */
type Instrument = {
  start(options: { note: number; velocity: number; time: number; duration?: number; ampRelease?: number }): (time?: number) => void;
  stop(): void;
  pedal?(down: boolean, time: number): void;
  setParam?: ResonantInstrument['setParam'];
  params?: ResonantInstrument['params'];
};
type Loaded = { inst: Instrument; ready: Promise<unknown> };

export const fold = (midi: number, [lo, hi]: readonly [number, number]) => {
  let m = midi;
  while (m < lo) m += 12;
  while (m > hi) m -= 12;
  return m;
};

/**
 * Routes each layer to a sampled instrument. Retriggering a key cuts the previous voice of that key on
 * the same instrument, as a real instrument re-strikes. One shared smplr scheduler with a lookahead
 * longer than the Player's horizon, so every note becomes a Web Audio voice at once and our Worker
 * clock alone decides timing.
 */
export class EnsembleOutput implements Output {
  private scheduler: ReturnType<typeof Scheduler>;
  private reverb: ReturnType<typeof Reverb>;
  /** Every instrument feeds the one reverb through this, after its trim. */
  private send: GainNode;
  /** Until the page sets its own (setRoom). */
  private room: Room = { amount: 0.5, seconds: 4 };
  private loaded = new Map<InstrumentName, Loaded>();
  private sounding = new Map<string, (time?: number) => void>();
  private request = 0;
  /** Parameter changes to the Resonant patches, by instrument: applied to a loaded synth at once, to a later one when it loads. */
  private edits = new Map<InstrumentName, Record<string, number>>();
  routing: Routing = {};
  /** Optional observer of the resolved note and its sampler voice/retrigger time. */
  onScheduledNote?: (note: ScheduledNote, voice: string, retriggerTime: number) => void;
  ready: Promise<unknown>;

  constructor(private context: AudioContext, private destination: AudioNode, routing: Routing) {
    this.scheduler = Scheduler(context, { lookaheadMs: 10_000 });
    this.reverb = Reverb(context);
    // Into the page's master, not smplr's default (the speakers), which the volume control does not reach.
    this.reverb.connect(destination);
    this.send = context.createGain();
    this.send.gain.value = sendGain(this.room.amount);
    this.send.connect(this.reverb.input);
    // Parameters exist only once the reverb's worklet has loaded; if it can't, the instruments play dry.
    this.reverb.ready().then(() => {
      // Darker than smplr's defaults: the highs go first, as in a real room.
      this.setReverbParam('bandwidth', 0.6);
      this.setReverbParam('damping', 0.25);
      this.setReverbParam('preDelay', 0.02 * context.sampleRate);
      this.setReverbParam('decay', decayFor(this.room.seconds));
    }, () => {});
    this.ready = this.route(routing);
  }

  private setReverbParam(name: 'bandwidth' | 'damping' | 'preDelay' | 'decay', value: number) {
    this.reverb.getParam(name)?.setValueAtTime(value, this.context.currentTime);
  }

  /** How much reverb, and how long: heard at once, on what is ringing too. */
  setRoom(room: Room) {
    this.room = room;
    this.send.gain.setTargetAtTime(sendGain(room.amount), this.context.currentTime, 0.05);
    this.setReverbParam('decay', decayFor(room.seconds));
    for (const [name, { inst }] of this.loaded) {
      const mix = this.sentPatch(name).reverb_mix;
      if (mix !== undefined) inst.setParam?.('reverb_mix', mix);
    }
  }

  /** What a Resonant synth is actually given: its patch, with its own reverb fading out as the room does. */
  private sentPatch(name: InstrumentName): Record<string, number> {
    const patch = this.resonantPatch(name);
    return patch.reverb_mix === undefined ? patch : { ...patch, reverb_mix: ownReverb(patch.reverb_mix, this.room.amount) };
  }

  /**
   * Change routing once the instruments it needs are loaded: until then the old routing keeps playing
   * (a not-yet-loaded instrument would drop its notes). The last request wins. On failure the old
   * routing stays and the error propagates.
   */
  async route(routing: Routing): Promise<void> {
    const request = ++this.request;
    await Promise.all([...new Set(Object.values(routing))].map((name) => this.instrument(name).ready));
    if (request === this.request) this.routing = routing;
  }

  /** Load instruments ahead of need, without changing the routing. */
  preload(routing: Routing): Promise<unknown> {
    return Promise.all([...new Set(Object.values(routing))].map((name) => this.instrument(name).ready));
  }

  private instrument(name: InstrumentName): Loaded {
    const existing = this.loaded.get(name);
    if (existing) return existing;
    // Each instrument through its own trim, so the three libraries sit at comparable levels.
    const trim = this.context.createGain();
    trim.gain.value = 10 ** (INSTRUMENTS[name].gainDb / 20);
    trim.connect(this.destination);
    trim.connect(this.send);
    const options = { destination: trim, scheduler: this.scheduler };
    const spec = INSTRUMENTS[name];
    let loaded: Loaded;
    if ('resonant' in spec) {
      // Synthesised: its own reverb (reverb_mix) is part of the patch; the shared room comes on top.
      const created = this.sentPatch(name);
      const synth = resonantInstrument(this.context, trim, created);
      loaded = {
        inst: synth.inst,
        // A synth ignores changes until it has loaded: once it has, send it what changed meanwhile.
        ready: synth.ready.then(() => {
          for (const [id, value] of Object.entries(this.sentPatch(name))) if (created[id] !== value) synth.inst.setParam(id, value);
        }),
      };
    } else if (name === 'marimba') {
      const inst = Sampler(this.context, { ...options, buffers: {} });
      // Reload only after the initial (empty) load has finished: smplr applies loads in the order they finish,
      // so an empty load landing after the preset left the marimba loaded but silent.
      loaded = {
        inst,
        ready: Promise.all([inst.ready, vcslPreset('Idiophones/Struck Idiophones/Marimba', INSTRUMENTS.marimba.release)])
          .then(([, preset]) => inst.reload(preset)),
      };
    } else {
      const inst = name === 'piano' ? SplendidGrandPiano(this.context, options) : Mallet(this.context, { ...options, instrument: 'Vibraphone - Soft Mallets' });
      loaded = { inst, ready: inst.ready };
    }
    loaded.ready = loaded.ready.catch((error: unknown) => {
      this.loaded.delete(name); // allow a retry
      throw error;
    });
    this.loaded.set(name, loaded);
    return loaded;
  }

  play({ midi, velocity, time, duration, layer }: ScheduledNote) {
    const name = this.routing[layer] ?? 'piano';
    const note = fold(midi, INSTRUMENTS[name].range);
    const key = `${name}:${note}`;
    this.sounding.get(key)?.(time);
    // Humanise: identical retriggers are what sounds mechanical. +-3 keeps each layer inside its velocity band.
    const jitterVelocity = Math.round((Math.random() - 0.5) * 6);
    const jitterTime = (Math.random() - 0.5) * 0.008;
    const ampRelease = INSTRUMENTS[name].release;
    const performedVelocity = velocity + jitterVelocity;
    const performedTime = time + jitterTime;
    const stop = this.instrument(name).inst.start({
      note, velocity: performedVelocity, time: performedTime, duration, ...(ampRelease ? { ampRelease } : {}),
    });
    this.sounding.set(key, stop);
    this.onScheduledNote?.({ midi: note, velocity: performedVelocity, time: performedTime, duration, layer }, key, time);
  }

  /** A Resonant instrument's patch as it now plays: its preset with any changes made here. */
  resonantPatch(name: InstrumentName): Record<string, number> {
    const spec = INSTRUMENTS[name];
    return 'resonant' in spec ? { ...spec.resonant, ...this.edits.get(name) } : {};
  }

  /** Change one parameter of a Resonant instrument, on what it plays from now on and on what is still ringing. */
  setResonantParam(name: InstrumentName, id: string, value: number) {
    if (!('resonant' in INSTRUMENTS[name])) return;
    this.edits.set(name, { ...this.edits.get(name), [id]: value });
    this.loaded.get(name)?.inst.setParam?.(id, this.sentPatch(name)[id]!);
  }

  /** Back to the instrument's preset. */
  resetResonant(name: InstrumentName) {
    const spec = INSTRUMENTS[name];
    if (!('resonant' in spec)) return;
    const edited = this.edits.get(name) ?? {};
    this.edits.delete(name);
    // Ids the preset leaves out go back to the synth's own default.
    const defaults = Object.fromEntries(this.loaded.get(name)?.inst.params?.().map((p) => [p.id, p.default]) ?? []);
    for (const id of Object.keys(edited)) {
      const value = this.sentPatch(name)[id] ?? defaults[id];
      if (value !== undefined) this.loaded.get(name)?.inst.setParam?.(id, value);
    }
  }

  /** Resonant Synth's parameter table (loads a Resonant instrument if none is). */
  async resonantParams(): Promise<ParamSpec[]> {
    const name: InstrumentName = [...this.loaded.keys()].find((n) => 'resonant' in INSTRUMENTS[n]) ?? 'resonant piano';
    const loaded = this.instrument(name);
    await loaded.ready;
    return loaded.inst.params?.() ?? [];
  }

  /** Sustain pedal on every loaded instrument that has one (the sample libraries have none). */
  pedal(down: boolean, time: number) {
    for (const { inst } of this.loaded.values()) inst.pedal?.(down, time);
  }

  /** Cuts sounding voices and those already scheduled for the future (Resonant Synth: releases them, lifting the pedal). */
  stopAll() {
    this.scheduler.stop();
    for (const { inst } of this.loaded.values()) inst.stop();
    this.sounding.clear();
  }
}
