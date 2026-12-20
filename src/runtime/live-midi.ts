import { MIDI_CHANNELS, midiByte } from './midi-file';
import type { Gate } from './scheduled-gates';

export type LiveMidiPort = Pick<MIDIOutput, 'send'>;
const HORIZON = 0.06; // Two Player ticks plus margin; only wake separately for imminent notes.

/** Project Web Audio's output position onto the performance clock used for browser wake-ups. */
export function midiAudioTime(ctx: Pick<AudioContext, 'currentTime' | 'getOutputTimestamp'>, wall: number) {
  const { contextTime, performanceTime } = ctx.getOutputTimestamp?.() ?? {};
  return performanceTime && contextTime !== undefined
    ? Math.max(0, Math.min(ctx.currentTime, contextTime + (wall - performanceTime) / 1000))
    : ctx.currentTime;
}

/** One selected port, Note On/Off only. Keep future notes here, not in an uncancellable driver queue. */
export class LiveMidi {
  private port?: LiveMidiPort;
  private since = Infinity;
  private lastPump = -Infinity;
  private active = new Map<number, Readonly<Gate>>();
  private channels: Map<string, number | undefined>;

  constructor(layers: readonly string[]) {
    this.channels = new Map(layers.map((name, i) => [name, MIDI_CHANNELS[i]]));
  }

  select(port?: LiveMidiPort) {
    this.suspend();
    this.port = port;
  }

  resume(audioTime: number) {
    if (this.port && this.since === Infinity) this.since = audioTime;
  }

  suspend() {
    this.since = Infinity;
    this.lastPump = -Infinity;
    for (const key of this.active.keys()) {
      try { this.release(key); } catch { /* a disconnected device cannot receive our Note Off */ }
    }
    this.active.clear();
  }

  /** Send due transitions only. Return milliseconds until the next due transition near the worker tick. */
  pump(notes: readonly Readonly<Gate>[], audioTime: number): number | undefined {
    if (!this.port || this.since === Infinity) return;
    const now = this.lastPump = Math.max(audioTime, this.lastPump);
    const until = now + HORIZON;
    const byKey = new Map<number, Readonly<Gate>[]>();
    for (const note of notes) {
      const channel = this.channels.get(note.layer);
      if (channel === undefined || note.time < this.since || note.time > until || note.end <= note.time) continue;
      const key = channel * 128 + midiByte(note.midi);
      const group = byKey.get(key);
      if (group) group.push(note);
      else byKey.set(key, [note]);
    }

    const current = new Map<number, Readonly<Gate>>();
    let next = Infinity;
    for (const [key, gates] of byKey) {
      gates.sort((a, b) => a.time - b.time);
      for (let i = 0; i < gates.length; i++) {
        const gate = gates[i]!;
        // One pitch on a stable channel has a single gate. Retrigger: off before the new on.
        const end = Math.min(gate.end, gates[i + 1]?.time ?? Infinity);
        if (end <= now || end <= gate.time) continue;
        if (gate.time <= now) {
          current.set(key, gate);
          next = Math.min(next, end);
        } else {
          next = Math.min(next, gate.time);
        }
      }
    }
    for (const [key, gate] of this.active) {
      if (current.get(key) !== gate) {
        this.release(key);
        this.active.delete(key);
      }
    }
    for (const [key, gate] of current) {
      if (this.active.get(key) !== gate) {
        this.port.send([0x90 | (key >> 7), key & 0x7f, midiByte(gate.velocity, 1)]);
        this.active.set(key, gate);
      }
    }
    return next <= until ? (next - now) * 1000 : undefined;
  }

  private release(key: number) {
    this.port!.send([0x80 | (key >> 7), key & 0x7f, 0]);
  }
}
