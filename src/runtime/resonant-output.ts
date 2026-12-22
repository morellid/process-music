// A Resonant Synth instrument behind the same start/stop shape as a smplr instrument, so EnsembleOutput routes
// layers to it like to any sample library. One synth (one engine, one patch) per instrument.
import { createResonantSynth, type ParamSpec, type ResonantSynth } from '../vendor/resonant-synth/resonant-synth.js';
import wasmUrl from '../vendor/resonant-synth/resonant.wasm?url';
import processorUrl from '../vendor/resonant-synth/resonant-processor.js?url';

export type StartOptions = { note: number; velocity: number; time: number; duration?: number };
export type ResonantInstrument = {
  start(options: StartOptions): (time?: number) => void;
  stop(): void;
  pedal(down: boolean, time: number): void;
  /** Change one parameter now, on the notes already sounding too (the synth glides it). */
  setParam(id: string, value: number): void;
  /** The synth's parameter table; empty until it has loaded. */
  params(): ParamSpec[];
};

/** `velocity` is MIDI 0-127, as for smplr. Notes asked for before the synth is ready are dropped (routing waits for `ready`). */
export function resonantInstrument(context: AudioContext, destination: AudioNode, patch: Record<string, number>) {
  let synth: ResonantSynth | undefined;
  const ready = createResonantSynth(context, { wasmUrl, processorUrl, params: patch, maxVoices: 24 }).then((s) => {
    s.connect(destination);
    synth = s;
  });
  const inst: ResonantInstrument = {
    start({ note, velocity, time, duration }) {
      if (!synth) return () => {};
      const v = Math.min(1, Math.max(0.01, velocity / 127));
      return synth.play(note, v, duration ?? 1, time);
    },
    // Cancel what is still scheduled and let what sounds die through its release: no click on stop.
    stop: () => {
      synth?.cancelScheduled();
      synth?.allNotesOff(); // also lifts the pedal
    },
    pedal: (down, time) => synth?.sustain(down, time),
    setParam: (id, value) => synth?.setParam(id, value),
    params: () => synth?.params ?? [],
  };
  return { inst, ready };
}
