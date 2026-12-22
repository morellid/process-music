import { expect, test, vi } from 'vitest';

// A fake smplr Sampler with the real one's behaviour that matters here: it starts loading its initial (empty)
// buffers at construction, and whichever load finishes last decides what the instrument plays.
const samplers: { preset: unknown }[] = [];
const starts = vi.fn();
const cuts = vi.fn();
vi.mock('smplr', () => {
  const later = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const inst = () => ({ start: (options: unknown) => { starts(options); return cuts; }, stop: () => {}, output: { addEffect: () => {} } });
  return {
    Scheduler: () => ({ stop: () => {} }),
    Reverb: () => ({ input: {}, connect: () => {}, ready: async () => {}, getParam: () => undefined }),
    SplendidGrandPiano: () => ({ ...inst(), ready: Promise.resolve() }),
    Mallet: () => ({ ...inst(), ready: Promise.resolve() }),
    Sampler: () => {
      const s = { ...inst(), preset: undefined as unknown, ready: Promise.resolve(), reload: async (p: unknown) => { await later(1); s.preset = p; } };
      // The initial empty load is slow (finishes after the preset has been fetched and reloaded) and overwrites it.
      s.ready = later(20).then(() => { s.preset = 'empty'; });
      samplers.push(s);
      return s;
    },
  };
});
vi.mock('./vcsl-crossfade', () => ({ vcslPreset: async () => 'marimba preset' }));

test('the marimba keeps its preset even when the initial empty load finishes last', async () => {
  const { EnsembleOutput } = await import('./ensemble-output');
  const fakeNode = { connect: () => {}, gain: { value: 1 } };
  const context = { createGain: () => ({ ...fakeNode }) } as unknown as AudioContext;
  const output = new EnsembleOutput(context, fakeNode as unknown as AudioNode, { pattern: 'marimba' });
  await output.ready;
  await new Promise((r) => setTimeout(r, 40)); // let any late load land
  expect(samplers[0]!.preset).toBe('marimba preset');
});

test('observer receives the exact sampler attack, folded pitch and nominal retrigger time without adding jitter', async () => {
  const { EnsembleOutput } = await import('./ensemble-output');
  const fakeNode = { connect: () => {}, gain: { value: 1 } };
  const ctx = { createGain: () => ({ ...fakeNode }) } as unknown as AudioContext;
  const output = new EnsembleOutput(ctx, fakeNode as unknown as AudioNode, { pattern: 'marimba', canon: 'marimba' });
  await output.ready;
  const observe = vi.fn();
  output.onScheduledNote = observe;
  const random = vi.spyOn(Math, 'random').mockReturnValue(0.75);
  try {
    output.play({ midi: 35, velocity: 51, time: 12, duration: 1, layer: 'pattern' });
    output.play({ midi: 47, velocity: 60, time: 12.5, duration: 0.5, layer: 'canon' });
    expect(starts).toHaveBeenLastCalledWith({ note: 47, velocity: 62, time: 12.502, duration: 0.5, ampRelease: 0.3 });
    expect(observe).toHaveBeenNthCalledWith(1, { midi: 47, velocity: 53, time: 12.002, duration: 1, layer: 'pattern' }, 'marimba:47', 12);
    expect(observe).toHaveBeenNthCalledWith(2, { midi: 47, velocity: 62, time: 12.502, duration: 0.5, layer: 'canon' }, 'marimba:47', 12.5);
    expect(cuts).toHaveBeenLastCalledWith(12.5);
    expect(random).toHaveBeenCalledTimes(4);
  } finally { random.mockRestore(); }
});
