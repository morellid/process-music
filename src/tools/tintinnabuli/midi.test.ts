import { expect, test } from 'vitest';
import { LiveMidi } from '../../runtime/live-midi';
import { parseMidi } from '../../runtime/midi-test-reader';
import { compose } from './compose';
import { SCORE_VOICES, scoreMidi } from './midi';
import type { Spec } from './model';

const spec: Spec = {
  key: 0, minor: false, centreOctave: 5, process: { kind: 'additive', n: 2 },
  modes: [1, 3], breath: 2, speeds: [1, 2, 4], t: { side: 'superior', position: 1 },
  instruments: { m: 'piano', t: 'piano' }, pedal: true, unitsPerMinute: 84,
};

test('exports every composed note exactly, with staggered canon entries and an eight-unit final chord', () => {
  const score = compose(spec);
  const bytes = scoreMidi(score);
  const { format, ppq, tracks } = parseMidi(bytes);
  expect(format).toBe(1);
  expect(ppq).toBe(960);
  expect(tracks.map((t) => t.name)).toEqual(['', 'M1', 'T1', 'M2', 'T2', 'M3', 'T3']);
  expect(tracks[0]?.tempos).toEqual([[0, 714286]]);
  expect(tracks[0]?.notes).toEqual([]);
  expect(tracks.every((t) => t.end === 42 * 960)).toBe(true);
  for (const [channel, track] of tracks.slice(1).entries()) {
    const expected = score.events.filter((e) => e.layer === track.name);
    const received = track.notes.filter((n) => n.on);
    const offs = track.notes.filter((n) => !n.on);
    expect(received).toEqual(expected.map((n) => ({ tick: n.pulse * 960, on: true, midi: n.midi, velocity: n.velocity, channel })));
    expect(offs).toEqual(expected.map((n) => ({ tick: (n.pulse + n.duration) * 960, on: false, midi: n.midi, velocity: 0, channel })));
    expect(received[0]?.tick).toBe([0, 0, 2, 2, 6, 6][channel]! * 960);
    expect(received.at(-1)?.tick).toBe(34 * 960);
    expect(offs.at(-1)?.tick).toBe(42 * 960);
  }
  expect(scoreMidi(score)).toEqual(bytes);
});

test('only present voices get tracks and their channels agree with the live port', () => {
  const single = compose({ ...spec, speeds: [1] });
  const { tracks } = parseMidi(scoreMidi(single));
  expect(tracks.map(({ name }) => name)).toEqual(['', 'M1', 'T1']);
  const firstNotes = single.events.filter((note) => note.pulse === 0);
  const received: number[][] = [];
  const live = new LiveMidi(SCORE_VOICES);
  live.select({ send: (bytes) => { received.push(Array.from(bytes)); } });
  live.resume(0);
  live.pump(firstNotes.map((n) => ({ ...n, time: 0, end: 1.5 })), 0);
  expect(received).toEqual(tracks.slice(1).map(({ notes }) => [0x90 | notes[0]!.channel, notes[0]!.midi, notes[0]!.velocity]));
  live.suspend();
  expect(received.slice(2)).toEqual(tracks.slice(1).map(({ notes }) => [0x80 | notes[0]!.channel, notes[0]!.midi, 0]));
});
