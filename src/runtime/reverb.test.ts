import { expect, test, vi } from 'vitest';

// The reverb amount control (Davide, 2026-12-22: "possiamo aggiungere riverbero a tintinnabuli ed a pulse?").
// One amount, 0..1, for the whole ensemble: 0.5 keeps today's levels, 0 is dry, 1 doubles them (at most 1).

const sends = new Map<string, number>(); // smplr instrument -> its reverb send
const reverbOut: unknown[] = [];
const synthParams: Record<string, number>[] = []; // one per Resonant synth: what it was created with, then set to
vi.mock('smplr', () => {
  const inst = (name: string) => ({
    start: () => () => {}, stop: () => {}, ready: Promise.resolve(),
    output: {
      addEffect: (_n: string, _e: unknown, mix: number) => sends.set(name, mix),
      setEffectMix: (_n: string, mix: number) => sends.set(name, mix),
    },
  });
  return {
    Scheduler: () => ({ stop: () => {} }),
    Reverb: () => ({ connect: (node: unknown) => reverbOut.push(node) }),
    SplendidGrandPiano: () => inst('piano'),
    Mallet: () => inst('vibraphone'),
  };
});
let loadMs = 0; // how long a synth takes to load (the real one fetches a wasm module and a worklet)
vi.mock('../vendor/resonant-synth/resonant-synth.js', () => ({
  createResonantSynth: async (_ctx: unknown, options: { params: Record<string, number> }) => {
    const params = { ...options.params };
    synthParams.push(params);
    await new Promise((r) => setTimeout(r, loadMs));
    return { connect: () => {}, setParam: (id: string, v: number) => { params[id] = v; }, params: [] };
  },
}));

const setup = async () => {
  const { EnsembleOutput, INSTRUMENTS } = await import('./ensemble-output');
  const master = { connect: () => {}, gain: { value: 1 } };
  const context = { createGain: () => ({ connect: () => {}, gain: { value: 1 } }), destination: 'speakers' } as unknown as AudioContext;
  sends.clear(); synthParams.length = 0;
  const out = new EnsembleOutput(context, master as unknown as AudioNode, { a: 'piano', b: 'vibraphone', c: 'resonant chime' });
  await out.ready;
  return { out, master, INSTRUMENTS };
};

test('the shared reverb plays into the master node, so the volume control reaches its tail', async () => {
  reverbOut.length = 0;
  const { master } = await setup();
  expect(reverbOut).toEqual([master]);
});

test('0.5 keeps today\'s levels, 0 is dry, 1 doubles them', async () => {
  const { out, INSTRUMENTS } = await setup();
  const chime = INSTRUMENTS['resonant chime'].resonant!.reverb_mix!; // 0.38
  expect(out.reverb).toBe(0.5);
  expect(Object.fromEntries(sends)).toEqual({ piano: 0.15, vibraphone: 0.25 });
  expect(synthParams[0]!.reverb_mix).toBe(chime);

  out.setReverb(0);
  expect(Object.fromEntries(sends)).toEqual({ piano: 0, vibraphone: 0 });
  expect(synthParams[0]!.reverb_mix).toBe(0);

  out.setReverb(1);
  expect(Object.fromEntries(sends)).toEqual({ piano: 0.3, vibraphone: 0.5 });
  expect(synthParams[0]!.reverb_mix).toBeCloseTo(0.76);
});

test('the amount also applies to instruments that load later, and to a reverb mix edited in the instrument controls', async () => {
  const { out } = await setup();
  out.setReverb(0.75); // x1.5
  await out.route({ a: 'resonant glass' }); // reverb_mix 0.4 in its preset
  expect(synthParams[1]!.reverb_mix).toBeCloseTo(0.6);

  out.setResonantParam('resonant glass', 'reverb_mix', 0.8);
  expect(synthParams[1]!.reverb_mix).toBe(1); // 1.2, capped
  expect(out.resonantPatch('resonant glass').reverb_mix).toBe(0.8); // the controls still show the patch's own value
});

test('an amount set while a synth is still loading reaches it once it has loaded (the page sets the stored one at startup)', async () => {
  const { EnsembleOutput } = await import('./ensemble-output');
  const node = { connect: () => {}, gain: { value: 1 } };
  const context = { createGain: () => ({ ...node }) } as unknown as AudioContext;
  synthParams.length = 0;
  loadMs = 10;
  try {
    const out = new EnsembleOutput(context, node as unknown as AudioNode, { a: 'resonant chime' });
    out.setReverb(0);
    out.setResonantParam('resonant chime', 'decay', 2);
    await out.ready;
    expect(synthParams[0]!.reverb_mix).toBe(0);
    expect(synthParams[0]!.decay).toBe(2);
  } finally { loadMs = 0; }
});
