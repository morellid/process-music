import type { ScheduledNote } from '../../runtime/types';

export type Gate = ScheduledNote & { end: number };
type Tempo = { time: number; micros: number };
type Take = { start: number; gates: Gate[]; tempos: Tempo[] };
const PPQ = 960;
const CHANNELS = Array.from({ length: 16 }, (_, i) => i).filter((i) => i !== 9);

const ascii = (s: string) => Array.from(new TextEncoder().encode(s));
const be = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * (bytes - i - 1))) & 0xff);
const vlq = (n: number) => {
  const bytes = [n & 0x7f];
  while ((n >>>= 7) > 0) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
};
const chunk = (id: string, body: number[]) => [...ascii(id), ...be(body.length, 4), ...body];
const meta = (kind: number, bytes: number[]) => [0xff, kind, ...vlq(bytes.length), ...bytes];

type Event = { tick: number; bytes: number[]; order?: number };
function track(events: Event[], end: number) {
  let last = 0;
  const body: number[] = [];
  for (const e of [...events, { tick: end, bytes: [0xff, 0x2f, 0], order: 2 }].sort(
    (a, b) => a.tick - b.tick || (a.order ?? 0) - (b.order ?? 0),
  )) {
    body.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  return chunk('MTrk', body);
}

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
    t.tick = Math.round(prev.tick + (t.time - prev.time) * PPQ * 1e6 / prev.micros);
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
    return Math.round(t.tick + (time - t.time) * PPQ * 1e6 / t.micros);
  }
  const endTick = Math.max(1, tickAt(end));
  const layers = [...new Set(notes.map((n) => n.layer))].sort();
  const byLayer = new Map(layers.map((name, i) => [name, {
    preferred: CHANNELS[i]!,
    events: [{ tick: 0, bytes: meta(0x03, ascii(name)), order: -1 }] as Event[],
  }]));
  const spare = CHANNELS.slice(layers.length);
  const channelUse = new Map<number, { end: number; layer: string }>();
  for (const n of notes.sort((a, b) => a.time - b.time)) {
    const at = Math.min(endTick - 1, tickAt(n.time));
    const off = Math.max(at + 1, tickAt(Math.min(n.end, end)));
    const pitch = Math.max(0, Math.min(127, Math.round(n.midi)));
    const velocity = Math.max(1, Math.min(127, Math.round(n.velocity)));
    const part = byLayer.get(n.layer)!;
    // Keep distinct layers apart, and separate overlapping gates of the same pitch
    // within a layer (different sampler voices, or retrigger jitter) on spare channels.
    const free = (channel: number) => {
      const prev = channelUse.get(channel * 128 + pitch);
      return !prev || prev.end < at || (prev.end === at && prev.layer === n.layer);
    };
    const channel = [part.preferred, ...spare].find(free) ?? part.preferred;
    channelUse.set(channel * 128 + pitch, { end: off, layer: n.layer });
    part.events.push({ tick: at, bytes: [0x90 | channel, pitch, velocity], order: 1 });
    part.events.push({ tick: off, bytes: [0x80 | channel, pitch, 0] });
  }
  return Uint8Array.from([
    ...chunk('MThd', [...be(1, 2), ...be(byLayer.size + 1, 2), ...be(PPQ, 2)]),
    ...track(map.map((t) => ({ tick: t.tick, bytes: meta(0x51, be(t.micros, 3)) })), endTick),
    ...Array.from(byLayer.values()).flatMap((part) => track(part.events, endTick)),
  ]);
}

/** Records scheduled note events against the same AudioContext clock as playback. */
export class MidiCapture {
  private pending: Gate[] = [];
  private latest = new Map<string, Gate>();
  private tempos: Tempo[] = [];
  private take?: Take;
  get recording() { return this.take !== undefined; }
  get scheduledNotes(): readonly Readonly<Gate>[] { return this.pending; }

  cycle(time: number, bpm: number, now: number) {
    // Keep the lookahead plus the history of the oldest held gate. A later short gate may
    // have retriggered it on the live MIDI channel even after that short gate has ended.
    let since = now;
    for (const n of this.pending) if (n.end >= now) since = Math.min(since, n.time);
    this.pending = this.pending.filter((n) => n.time >= since);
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
    const previous = this.latest.get(voice);
    if (previous) previous.end = Math.min(previous.end, retriggerTime);
    const gate = { ...note, end: note.time + note.duration };
    this.latest.set(voice, gate);
    this.pending.push(gate);
    this.take?.gates.push(gate);
  }

  start(now: number) {
    this.take = {
      start: now,
      gates: this.pending.filter((n) => n.time >= now),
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
    this.pending = [];
    this.latest.clear();
    this.tempos = [];
    this.take = undefined;
  }
}
