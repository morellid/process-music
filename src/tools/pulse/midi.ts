import { MIDI_CHANNELS, MIDI_PPQ, midiByte, noteEvents, writeMidiFile, type MidiEvent } from '../../runtime/midi-file';
import { ScheduledGates, type Gate } from '../../runtime/scheduled-gates';
import type { ScheduledNote } from '../../runtime/types';

type Tempo = { time: number; micros: number };
type Take = { start: number; gates: Gate[]; tempos: Tempo[] };
function encode(take: Take, end: number, fallbackMicros: number): Uint8Array<ArrayBuffer> | undefined {
  const notes = take.gates.filter((n) => n.time >= take.start && n.time < end && n.end > n.time);
  if (!notes.length) return undefined;
  const firstMicros = take.tempos.filter((t) => t.time <= take.start).at(-1)?.micros ?? take.tempos[0]?.micros ?? fallbackMicros;
  const map = [{ time: take.start, micros: firstMicros }, ...take.tempos.filter((t) => t.time > take.start && t.time < end)]
    .filter((t, i, all) => i === 0 || t.micros !== all[i - 1]!.micros)
    .map((t) => ({ ...t, tick: 0 }));
  for (let i = 1; i < map.length; i++) {
    const prev = map[i - 1]!;
    const t = map[i]!;
    t.tick = Math.round(prev.tick + (t.time - prev.time) * MIDI_PPQ * 1e6 / prev.micros);
  }
  // Binary search keeps long recordings with gradual tempo changes fast to export.
  function tickAt(time: number) {
    let lo = 0, hi = map.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (map[mid]!.time <= time) lo = mid;
      else hi = mid;
    }
    const t = map[lo]!;
    return Math.round(t.tick + (time - t.time) * MIDI_PPQ * 1e6 / t.micros);
  }
  const endTick = Math.max(1, tickAt(end));
  const layers = [...new Set(notes.map((n) => n.layer))].sort();
  const byLayer = new Map(layers.map((name, i) => [name, {
    preferred: MIDI_CHANNELS[i]!,
    events: [] as MidiEvent[],
  }]));
  const spare = MIDI_CHANNELS.slice(layers.length);
  const channelUse = new Map<number, { end: number; layer: string }>();
  for (const n of notes.sort((a, b) => a.time - b.time)) {
    const at = Math.min(endTick - 1, tickAt(n.time));
    const off = Math.max(at + 1, tickAt(Math.min(n.end, end)));
    const pitch = midiByte(n.midi);
    const part = byLayer.get(n.layer)!;
    // Keep distinct layers apart, and separate overlapping gates of the same pitch
    // within a layer (different sampler voices, or retrigger jitter) on spare channels.
    const free = (channel: number) => {
      const prev = channelUse.get(channel * 128 + pitch);
      return !prev || prev.end < at || (prev.end === at && prev.layer === n.layer);
    };
    const channel = [part.preferred, ...spare].find(free) ?? part.preferred;
    channelUse.set(channel * 128 + pitch, { end: off, layer: n.layer });
    part.events.push(...noteEvents(channel, pitch, n.velocity, at, off));
  }
  return writeMidiFile(map, Array.from(byLayer, ([name, part]) => ({ name, events: part.events })), endTick);
}

/** Records scheduled note events against the same AudioContext clock as playback. */
export class MidiCapture {
  private scheduled = new ScheduledGates();
  private tempos: Tempo[] = [];
  private take?: Take;
  get recording() { return this.take !== undefined; }
  get scheduledNotes() { return this.scheduled.notes; }

  cycle(time: number, bpm: number, now: number) {
    this.scheduled.prune(now);
    let active = this.tempos.length - 1;
    while (active >= 0 && this.tempos[active]!.time > now) active--;
    if (active > 0) this.tempos.splice(0, active);
    const micros = Math.round(60e6 / bpm);
    if (this.tempos.at(-1)?.micros !== micros) {
      const tempo = { time, micros };
      this.tempos.push(tempo);
      this.take?.tempos.push(tempo);
    }
  }

  note(note: ScheduledNote, voice: string, retriggerTime: number) {
    const gate = this.scheduled.note(note, voice, retriggerTime);
    this.take?.gates.push(gate);
  }

  start(now: number) {
    this.take = {
      start: now,
      gates: this.scheduled.notes.filter((n) => n.time >= now),
      tempos: [...this.tempos],
    };
  }

  stop(now: number, bpm: number) {
    const take = this.take;
    this.take = undefined;
    return take && encode(take, now, Math.round(60e6 / bpm));
  }

  /** Transport stop cancels every future note and invalidates the lookahead. */
  clear() {
    this.scheduled.clear();
    this.tempos = [];
    this.take = undefined;
  }
}
