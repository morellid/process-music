import { expect, test } from 'vitest';
import { LiveMidi, midiAudioTime, type LiveMidiPort } from '../../runtime/live-midi';
import { LAYERS } from '../../runtime/routing';
import type { Gate } from '../../runtime/scheduled-gates';
import { MidiCapture } from './midi';

const gate = (time: number, end: number, layer = 'pulse', midi = 60, velocity = 70): Gate =>
  ({ time, end, layer, midi, velocity, duration: end - time });

function mockPort() {
  const received: number[][] = [];
  const port: LiveMidiPort & { received: number[][]; disconnected: boolean } = {
    received, disconnected: false,
    send(data, at) {
      expect(at).toBeUndefined(); // Chromium cannot cancel timestamped sends.
      if (this.disconnected) throw new DOMException('Unplugged', 'InvalidStateError');
      received.push(Array.from(data));
    },
  };
  return port;
}

test('projects the audio device position onto the performance clock without passing rendered audio', () => {
  const ctx = { currentTime: 2, getOutputTimestamp: () => ({ contextTime: 1.94, performanceTime: 3000 }) };
  expect(midiAudioTime(ctx, 3020)).toBeCloseTo(1.96);
  expect(midiAudioTime(ctx, 3999)).toBe(2);
  expect(midiAudioTime({ ...ctx, getOutputTimestamp: () => ({ contextTime: 0, performanceTime: 0 }) }, 500)).toBe(2);
});

test('opt-in during a cycle skips elapsed attacks and keeps already-queued future notes and channels', () => {
  const live = new LiveMidi(LAYERS);
  const out = mockPort();
  const notes = [gate(0.98, 1.03), gate(1.02, 1.055, 'pattern', 61, 0), gate(1.03, 1.045, 'bass', 61, 132)];
  live.pump(notes, 1);
  live.select(out);
  live.pump(notes, 1);
  expect(out.received).toEqual([]);

  live.resume(1);
  expect(live.pump(notes, 1)).toBeCloseTo(20);
  live.pump(notes, 1.019);
  expect(out.received).toEqual([]);
  expect(live.pump(notes, 1.02)).toBeCloseTo(10);
  live.pump(notes, 1.0199); // slightly jittery timestamp must not undo the attack
  live.pump(notes, 1.03);
  expect(out.received).toEqual([[0x93, 61, 1], [0x91, 61, 127]]);
  live.pump(notes, 1.045);
  live.pump(notes, 1.055);
  expect(out.received).toEqual([[0x93, 61, 1], [0x91, 61, 127], [0x81, 61, 0], [0x83, 61, 0]]);
});

test('overlapping same-pitch attacks use off before on, while a second layer has its own gate', () => {
  const live = new LiveMidi(LAYERS);
  const out = mockPort();
  const notes = [gate(1.005, 1.06, 'bass'), gate(1.02, 1.04, 'bass', 60, 80), gate(1.015, 1.03, 'canon')];
  live.select(out);
  live.resume(1);
  for (const now of [1.005, 1.015, 1.02, 1.03, 1.04, 1.07]) live.pump(notes, now);
  expect(out.received).toEqual([
    [0x91, 60, 70], [0x94, 60, 70], [0x81, 60, 0], [0x91, 60, 80], [0x84, 60, 0], [0x81, 60, 0],
  ]);
});

test('pause releases only sent notes and cancels future sends; resume keeps remaining attacks', () => {
  const live = new LiveMidi(LAYERS);
  const out = mockPort();
  const notes = [gate(1.01, 1.2, 'pattern', 60), gate(1.05, 1.09, 'bass', 32)];
  live.select(out);
  live.resume(1);
  live.pump(notes, 1.01);
  expect(live.pump(notes, 1.02)).toBeCloseTo(30);
  live.suspend();
  expect(out.received).toEqual([[0x93, 60, 70], [0x83, 60, 0]]);
  expect(live.pump(notes, 1.5)).toBeUndefined(); // even if an old wake-up ran
  expect(out.received).toHaveLength(2);
  live.resume(1.02);
  expect(live.pump(notes, 1.02)).toBeCloseTo(30);
  live.pump(notes, 1.05);
  live.pump(notes, 1.09);
  expect(out.received).toEqual([[0x93, 60, 70], [0x83, 60, 0], [0x91, 32, 70], [0x81, 32, 0]]);
});

test('switches releases only on the old port and safely drops local state when it disconnects', () => {
  const live = new LiveMidi(LAYERS);
  const out = mockPort(), other = mockPort();
  const notes = [gate(1.005, 1.2), gate(1.045, 1.3, 'bass', 34)];
  live.select(out);
  live.resume(1);
  live.pump(notes, 1.005);
  live.select(other);
  live.resume(1.02);
  live.pump(notes, 1.05);
  expect(out.received).toEqual([[0x90, 60, 70], [0x80, 60, 0]]);
  expect(other.received).toEqual([[0x91, 34, 70]]);
  other.disconnected = true;
  expect(() => live.select(undefined)).not.toThrow();
  live.resume(2);
  live.pump([gate(2.01, 2.04)], 2.02);
  expect(other.received).toHaveLength(1);
});

test('a later cut from another sampler layer moves a future note-off without sending it early', () => {
  const live = new LiveMidi(LAYERS);
  const out = mockPort();
  const capture = new MidiCapture();
  capture.note(gate(1.015, 1.055), 'piano:60', 1.015);
  live.select(out);
  live.resume(1);
  expect(live.pump(capture.scheduledNotes, 1.02)).toBeCloseTo(35);
  capture.note(gate(1.04, 1.05, 'canon'), 'piano:60', 1.039);
  expect(live.pump(capture.scheduledNotes, 1.02)).toBeCloseTo(19);
  expect(out.received).toEqual([[0x90, 60, 70]]);
  for (const now of [1.039, 1.04, 1.05, 1.055]) live.pump(capture.scheduledNotes, now);
  expect(out.received).toEqual([[0x90, 60, 70], [0x80, 60, 0], [0x94, 60, 70], [0x84, 60, 0]]);
});

test('capture retains retrigger history for a longer gate; after stop no old note can replay', () => {
  const live = new LiveMidi(LAYERS);
  const out = mockPort();
  const capture = new MidiCapture();
  capture.note(gate(1.01, 1.8), 'piano:60', 1.01);
  capture.note(gate(1.03, 1.04), 'marimba:60', 1.03);
  live.select(out);
  live.resume(1);
  for (const now of [1.01, 1.03, 1.04]) live.pump(capture.scheduledNotes, now);
  capture.cycle(1.5, 120, 1.08);
  live.pump(capture.scheduledNotes, 1.08);
  expect(out.received).toEqual([[0x90, 60, 70], [0x80, 60, 0], [0x90, 60, 70], [0x80, 60, 0]]);
  live.suspend();
  capture.clear();
  live.resume(2);
  live.pump(capture.scheduledNotes, 2);
  expect(out.received).toHaveLength(4);
});
