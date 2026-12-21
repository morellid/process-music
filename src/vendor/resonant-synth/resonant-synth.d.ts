export type ParamInfo = {
  id: string;
  name: string;
  unit: string;
  min: number;
  max: number;
  default: number;
  log: boolean;
  value: number;
};

export type ResonantSynthOptions = {
  /** Folder of resonant-worklet.js and resonant-synth.wasm, resolved against this module. */
  baseUrl?: string | URL;
  /** The two files by their own URLs, when a bundler renames them (overrides baseUrl). */
  wasmUrl?: string | URL;
  workletUrl?: string | URL;
  /** Initial parameter values by id. */
  params?: Record<string, number>;
  /** Polyphony, 1..32 (default 16). */
  maxVoices?: number;
};

export function createResonantSynth(context: BaseAudioContext, options?: ResonantSynthOptions): Promise<ResonantSynth>;

export class ResonantSynth {
  readonly context: BaseAudioContext;
  readonly node: AudioWorkletNode;
  readonly params: ParamInfo[];
  noteOn(note: number, velocity: number, time?: number): number;
  noteOff(note: number, time?: number, id?: number): void;
  play(note: number, velocity: number, time: number, duration?: number): (at?: number) => void;
  sustain(down: boolean, time?: number): void;
  setParam(id: string, value: number, time?: number): void;
  cancelScheduled(): void;
  allNotesOff(time?: number): void;
  stop(): void;
  reset(time?: number): void;
  sync(): Promise<void>;
  connect(destination: AudioNode): AudioNode;
  disconnect(): void;
}
