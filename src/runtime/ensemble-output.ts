import { Mallet, Reverb, Sampler, Scheduler, SplendidGrandPiano } from 'smplr';
import type { Output, ScheduledNote } from './types';
import { vcslPreset } from './vcsl-crossfade';
import { INSTRUMENTS, type InstrumentName, type Routing } from './routing';
import { resonantInstrument, type ResonantInstrument } from './resonant-output';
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
  private room: ReturnType<typeof Reverb>;
  /** Each sample library's reverb send at amount 0.5, to scale when the amount changes. */
  private sends: { output: { setEffectMix(name: string, mix: number): void }; base: number }[] = [];
  /** Reverb amount for the whole ensemble, 0..1: 0.5 keeps each instrument's own level, 0 is dry, 1 doubles it. */
  reverb = 0.5;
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
    this.room = Reverb(context);
    this.room.connect(destination); // smplr plays it to the speakers otherwise, past the volume control
    this.ready = this.route(routing);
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
    const options = { destination: trim, scheduler: this.scheduler };
    const spec = INSTRUMENTS[name];
    let loaded: Loaded;
    if ('resonant' in spec) {
      // Synthesised: its own reverb is part of the patch, so no send to the shared one.
      const patch: Record<string, number> = { ...spec.resonant, ...this.edits.get(name) };
      const created: Record<string, number> = { ...patch, reverb_mix: this.scaled(patch.reverb_mix ?? 0) };
      const synth = resonantInstrument(this.context, trim, created);
      // A synth ignores changes until it has loaded: once it has, send it what changed meanwhile.
      loaded = {
        inst: synth.inst,
        ready: synth.ready.then(() => {
          const now = this.resonantPatch(name);
          for (const [id, value] of Object.entries({ ...now, reverb_mix: this.scaled(now.reverb_mix ?? 0) })) {
            if (created[id] !== value) synth.inst.setParam(id, value);
          }
        }),
      };
    } else if (name === 'marimba') {
      const inst = Sampler(this.context, { ...options, buffers: {} });
      this.send(inst.output, 0.25);
      // Reload only after the initial (empty) load has finished: smplr applies loads in the order they finish,
      // so an empty load landing after the preset left the marimba loaded but silent.
      loaded = {
        inst,
        ready: Promise.all([inst.ready, vcslPreset('Idiophones/Struck Idiophones/Marimba', INSTRUMENTS.marimba.release)])
          .then(([, preset]) => inst.reload(preset)),
      };
    } else {
      const inst = name === 'piano' ? SplendidGrandPiano(this.context, options) : Mallet(this.context, { ...options, instrument: 'Vibraphone - Soft Mallets' });
      this.send(inst.output, name === 'piano' ? 0.15 : 0.25);
      loaded = { inst, ready: inst.ready };
    }
    loaded.ready = loaded.ready.catch((error: unknown) => {
      this.loaded.delete(name); // allow a retry
      throw error;
    });
    this.loaded.set(name, loaded);
    return loaded;
  }

  private scaled(mix: number) {
    return Math.min(1, mix * 2 * this.reverb);
  }

  private send(output: { addEffect(name: string, effect: ReturnType<typeof Reverb>, mix: number): void; setEffectMix(name: string, mix: number): void }, base: number) {
    output.addEffect('reverb', this.room, this.scaled(base));
    this.sends.push({ output, base });
  }

  /** Reverb amount, 0..1, on every instrument: loaded ones now (notes still ringing too), later ones when they load. */
  setReverb(amount: number) {
    this.reverb = Math.max(0, Math.min(1, amount));
    for (const { output, base } of this.sends) output.setEffectMix('reverb', this.scaled(base));
    for (const [name, { inst }] of this.loaded) {
      if ('resonant' in INSTRUMENTS[name]) inst.setParam?.('reverb_mix', this.scaled(this.resonantPatch(name).reverb_mix ?? 0));
    }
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
    this.loaded.get(name)?.inst.setParam?.(id, id === 'reverb_mix' ? this.scaled(value) : value);
  }

  /** Back to the instrument's preset. */
  resetResonant(name: InstrumentName) {
    const spec = INSTRUMENTS[name];
    if (!('resonant' in spec)) return;
    const edited = this.edits.get(name) ?? {};
    this.edits.delete(name);
    const preset: Record<string, number> = spec.resonant;
    // Ids the preset leaves out go back to the synth's own default.
    const defaults = Object.fromEntries(this.loaded.get(name)?.inst.params?.().map((p) => [p.id, p.default]) ?? []);
    for (const id of Object.keys(edited)) {
      const value = preset[id] ?? defaults[id];
      if (value !== undefined) this.loaded.get(name)?.inst.setParam?.(id, id === 'reverb_mix' ? this.scaled(value) : value);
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
