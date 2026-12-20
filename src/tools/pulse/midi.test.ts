import { expect, test } from 'vitest';
import { MidiCapture } from './midi';

// Independent SMF reader: validates chunk lengths, deltas and explicit note-off messages.
function parse(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number, len: number) => new TextDecoder().decode(bytes.subarray(at, at + len));
  expect(text(0, 4)).toBe('MThd');
  expect(view.getUint32(4)).toBe(6);
  const format = view.getUint16(8);
  const count = view.getUint16(10);
  const ppq = view.getUint16(12);
  let i = 14;
  function variable() {
    let n = 0, byte: number;
    do {
      byte = view.getUint8(i++);
      n = (n << 7) + (byte & 127);
    } while (byte & 128);
    return n;
  }
  const tracks = Array.from({ length: count }, () => {
    expect(text(i, 4)).toBe('MTrk');
    const end = i + 8 + view.getUint32(i + 4);
    i += 8;
    let tick = 0, name = '', ended = false;
    const tempos: [number, number][] = [];
    const notes: { tick: number; on: boolean; midi: number; velocity: number; channel: number }[] = [];
    while (i < end) {
      expect(ended).toBe(false);
      tick += variable();
      const status = view.getUint8(i++);
      if (status === 0xff) {
        const kind = view.getUint8(i++);
        const len = variable();
        if (kind === 3) name = text(i, len);
        if (kind === 0x51) {
          expect(len).toBe(3);
          tempos.push([tick, 256 * view.getUint16(i) + view.getUint8(i + 2)]);
        }
        if (kind === 0x2f) ended = true;
        i += len;
      } else {
        expect([0x80, 0x90]).toContain(status & 0xf0);
        const midi = view.getUint8(i++), velocity = view.getUint8(i++);
        notes.push({ tick, on: (status & 0xf0) === 0x90, midi, velocity, channel: status & 15 });
      }
    }
    expect(ended).toBe(true);
    expect(i).toBe(end);
    return { name, tempos, notes, end: tick };
  });
  expect(i).toBe(bytes.length);
  return { format, ppq, tracks };
}

const note = (rec: MidiCapture, time: number, duration: number, midi: number, velocity: number, layer: string,
  voice = layer + ':' + midi, cut = time) => rec.note({ time, duration, midi, velocity, layer }, voice, cut);

test('records the real interval, including previous lookahead and tempo changes, in named SMF type 1 tracks', () => {
  const rec = new MidiCapture();
  rec.cycle(30, 120, 29);
  note(rec, 30, 2, 60, 65, 'pulse');
  note(rec, 30.25, 0.125, 64, 71, 'pulse');
  rec.start(30.125);
  rec.cycle(30.5, 60, 30.2);
  note(rec, 30.55, 1, 45, 50, 'bass');
  note(rec, 30.75, 0.2, 49, 88, 'bass'); // at stop is not in the take
  note(rec, 31, 0.2, 77, 78, 'canon'); // only queued, never heard in this take
  const { format, ppq, tracks } = parse(rec.stop(30.75, 120)!);
  expect(format).toBe(1);
  expect(ppq).toBe(960);
  expect(tracks.map((t) => t.name)).toEqual(['', 'bass', 'pulse']);
  expect(tracks[0]!.tempos).toEqual([[0, 500000], [720, 1000000]]);
  expect(tracks[1]!.notes).toEqual([
    { tick: 768, on: true, midi: 45, velocity: 50, channel: 0 },
    { tick: 960, on: false, midi: 45, velocity: 0, channel: 0 },
  ]);
  expect(tracks[2]!.notes).toEqual([
    { tick: 240, on: true, midi: 64, velocity: 71, channel: 1 },
    { tick: 480, on: false, midi: 64, velocity: 0, channel: 1 },
  ]);
  expect(tracks.every((track) => track.end === 960)).toBe(true);
});

test('clips a sampler retrigger in another layer, and keeps overlapping pitches on separate channels', () => {
  const rec = new MidiCapture();
  rec.start(0);
  note(rec, 0, 0.8, 60, 83, 'pulse', 'piano:60');
  note(rec, 0.25, 0.5, 60, 51, 'bass', 'piano:60');
  note(rec, 0.375, 0.375, 60, 66, 'bass', 'marimba:60');
  note(rec, 0.75, 0.25, 60, 0, 'bass', 'vibes:60');
  const { tracks } = parse(rec.stop(1, 120)!);
  const [, bass, pulse] = tracks;
  expect(pulse!.notes.map(({ tick }) => tick)).toEqual([0, 480]);
  const voices = bass!.notes.filter(({ on }) => on);
  expect(voices.map(({ channel }) => channel)).toEqual([0, 2, 0]);
  expect(voices.map(({ velocity }) => velocity)).toEqual([51, 66, 1]);
  expect(bass!.notes.filter(({ tick }) => tick === 1440).map(({ on }) => on)).toEqual([false, false, true]);
});

test('stopping an empty take yields no file; a new take can reuse lookahead until transport invalidates it', () => {
  const rec = new MidiCapture();
  rec.cycle(1, 90, 0);
  note(rec, 1.25, 1, 71, 62, 'pattern');
  rec.start(1);
  expect(rec.recording).toBe(true);
  expect(rec.stop(1.2, 90)).toBeUndefined();
  expect(rec.recording).toBe(false);
  rec.start(1.25);
  expect(parse(rec.stop(1.5, 90)!).tracks[1]!.notes[0]!.tick).toBe(0);
  rec.clear();
  rec.start(1.25);
  expect(rec.stop(2, 90)).toBeUndefined();
});
