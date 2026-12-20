export const MIDI_PPQ = 960;
export const MIDI_CHANNELS = Array.from({ length: 16 }, (_, i) => i).filter((i) => i !== 9);

const ascii = (s: string) => Array.from(new TextEncoder().encode(s));
const be = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => (n >>> (8 * (bytes - i - 1))) & 0xff);
const vlq = (n: number) => {
  const bytes = [n & 0x7f];
  while ((n >>>= 7) > 0) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
};
const chunk = (id: string, body: number[]) => [...ascii(id), ...be(body.length, 4), ...body];
const meta = (kind: number, bytes: number[]) => [0xff, kind, ...vlq(bytes.length), ...bytes];

export type MidiEvent = { tick: number; bytes: number[]; order?: number };
function track(events: MidiEvent[], end: number) {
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

export type MidiTrack = { name: string; events: MidiEvent[] };
export const midiByte = (value: number, minimum = 0) => Math.min(127, Math.max(minimum, Math.round(value)));

export function noteEvents(channel: number, midi: number, velocity: number, at: number, off: number): MidiEvent[] {
  const pitch = midiByte(midi);
  return [
    { tick: at, bytes: [0x90 | channel, pitch, midiByte(velocity, 1)], order: 1 },
    { tick: off, bytes: [0x80 | channel, pitch, 0] },
  ];
}

/** Write Type 1 SMF. The caller decides how musical time maps to the fixed pulse grid. */
export function writeMidiFile(tempos: readonly { tick: number; micros: number }[], parts: readonly MidiTrack[], endTick: number): Uint8Array<ArrayBuffer> {
  return Uint8Array.from([
    ...chunk('MThd', [...be(1, 2), ...be(parts.length + 1, 2), ...be(MIDI_PPQ, 2)]),
    ...track(tempos.map((t) => ({ tick: t.tick, bytes: meta(0x51, be(t.micros, 3)) })), endTick),
    ...parts.flatMap(({ name, events }) => track(
      [{ tick: 0, bytes: meta(0x03, ascii(name)), order: -1 }, ...events], endTick,
    )),
  ]);
}
