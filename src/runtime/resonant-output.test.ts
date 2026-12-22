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
      setParam: (id: string, value: number) => calls.push(['set', id, value]),
      params: [{ id: 'hardness', default: 0.45 }, { id: 'decay', default: 3.5 }],
    };
  },
}));
vi.mock('smplr', () => ({ Scheduler: () => ({ stop: () => {} }), Reverb: () => ({ input: {}, connect: () => {}, ready: async () => {}, getParam: () => undefined }) }));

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

test('instrument controls: a change reaches the loaded synth and later ones; reset returns to the preset', async () => {
  const { EnsembleOutput, INSTRUMENTS } = await import('./ensemble-output');
  const fakeNode = { connect: () => {}, gain: { value: 1 } };
  const context = { createGain: () => ({ ...fakeNode }) } as unknown as AudioContext;
  const out = new EnsembleOutput(context, fakeNode as unknown as AudioNode, { M1: 'resonant voice' });
  await out.ready;
  calls.length = 0;
  out.setResonantParam('resonant voice', 'hardness', 0.1);
  expect(calls).toEqual([['set', 'hardness', 0.1]]);
  expect(out.resonantPatch('resonant voice').hardness).toBe(0.1);

  out.setResonantParam('resonant harp', 'decay', 7); // not loaded yet: kept for when it loads
  await out.route({ M1: 'resonant voice', T1: 'resonant harp' });
  expect(calls.at(-1)).toEqual(['create', { ...INSTRUMENTS['resonant harp'].resonant, decay: 7 }]);

  out.resetResonant('resonant voice');
  expect(calls.at(-1)).toEqual(['set', 'hardness', INSTRUMENTS['resonant voice'].resonant.hardness]);
  expect(out.resonantPatch('resonant voice')).toEqual(INSTRUMENTS['resonant voice'].resonant);
  expect((await out.resonantParams()).map((p) => p.id)).toEqual(['hardness', 'decay']);
});

test('reverb off is dry on a Resonant instrument too, even when set while its synth is still loading', async () => {
  const { EnsembleOutput, INSTRUMENTS } = await import('./ensemble-output');
  const fakeNode = { connect: () => {}, gain: { value: 1, setTargetAtTime: () => {} } };
  const context = { createGain: () => ({ ...fakeNode }) } as unknown as AudioContext;
  calls.length = 0;
  const out = new EnsembleOutput(context, fakeNode as unknown as AudioNode, { T1: 'resonant chime' });
  out.setRoom({ amount: 0, seconds: 4 }); // as the page does at startup, before the synth has loaded
  out.setResonantParam('resonant chime', 'decay', 2);
  await out.ready;
  expect(calls).toContainEqual(['set', 'reverb_mix', 0]);
  expect(calls).toContainEqual(['set', 'decay', 2]);

  out.setRoom({ amount: 0.8, seconds: 4 });
  expect(calls.at(-1)).toEqual(['set', 'reverb_mix', INSTRUMENTS['resonant chime'].resonant.reverb_mix]);
  out.setRoom({ amount: 0, seconds: 4 });
  out.setResonantParam('resonant chime', 'reverb_mix', 1);
  expect(calls.at(-1)).toEqual(['set', 'reverb_mix', 0]);
  expect(out.resonantPatch('resonant chime').reverb_mix).toBe(1); // the controls show the patch's own value
});
