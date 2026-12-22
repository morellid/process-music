import { expect, test, vi } from 'vitest';

// A fake Resonant Synth that records what the instrument asks of it.
const calls: unknown[][] = [];
vi.mock('../vendor/resonant-synth/resonant-synth.js', () => ({
  createResonantSynth: async (_ctx: unknown, options: { params: Record<string, number> }) => {
    calls.push(['create', options.params]);
    return {
      connect: () => {},
      play: (note: number, velocity: number, duration: number, time: number) => {
        calls.push(['play', note, velocity, time, duration]);
        return (at?: number) => calls.push(['release', note, at]);
      },
      sustain: (down: boolean, time: number) => calls.push(['sustain', down, time]),
      cancelScheduled: () => calls.push(['cancel']),
      allNotesOff: () => calls.push(['stop']),
    };
  },
}));
vi.mock('smplr', () => ({ Scheduler: () => ({ stop: () => {} }), Reverb: () => ({}) }));

test('a layer routed to a Resonant instrument plays on the synth, with its patch, pedal and a clean stop', async () => {
  const { EnsembleOutput, INSTRUMENTS } = await import('./ensemble-output');
  const fakeNode = { connect: () => {}, gain: { value: 1 } };
  const context = { createGain: () => ({ ...fakeNode }) } as unknown as AudioContext;
  const out = new EnsembleOutput(context, fakeNode as unknown as AudioNode, { M1: 'resonant piano' });
  await out.ready;
  expect(calls[0]).toEqual(['create', INSTRUMENTS['resonant piano'].resonant]);

  out.pedal(true, 1);
  out.play({ midi: 69, velocity: 64, time: 1, duration: 0.5, layer: 'M1' });
  out.play({ midi: 69, velocity: 64, time: 1.5, duration: 0.5, layer: 'M1' }); // the same key again
  out.stopAll();

  expect(calls[1]).toEqual(['sustain', true, 1]);
  const [, note, velocity, time, duration] = calls[2] as number[];
  expect(note).toBe(69);
  expect(velocity).toBeGreaterThanOrEqual(61 / 127); // MIDI velocity to 0..1, humanised by at most 3
  expect(velocity).toBeLessThanOrEqual(67 / 127);
  expect(Math.abs(time! - 1)).toBeLessThan(0.005);
  expect(duration).toBe(0.5);
  expect(calls[3]).toEqual(['release', 69, 1.5]); // the earlier strike is released where the new one starts
  expect(calls.slice(-2)).toEqual([['cancel'], ['stop']]);
});
