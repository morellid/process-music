// Types for the part of Resonant Synth's Web API this app uses (the build ships plain JavaScript).
export type ParamSpec = { id: string; name: string; unit: string; min: number; max: number; default: number; log: boolean };

export function createResonantSynth(
  context: BaseAudioContext,
  options?: { wasmUrl?: string | URL; processorUrl?: string | URL; maxVoices?: number; params?: Record<string, number> },
): Promise<ResonantSynth>;

export class ResonantSynth {
  readonly params: ParamSpec[];
  connect(destination: AudioNode): AudioNode;
  disconnect(): void;
  noteOn(note: number, velocity?: number, time?: number): void;
  noteOff(note: number, time?: number): void;
  /** Returns a function that releases this strike early. */
  play(note: number, velocity?: number, duration?: number, time?: number): (time?: number) => void;
  sustain(down: boolean, time?: number): void;
  setParam(id: string, value: number, time?: number): void;
  allNotesOff(time?: number): void;
  cancelScheduled(): void;
  panic(): void;
  sync(): Promise<void>;
  dispose(): void;
}
