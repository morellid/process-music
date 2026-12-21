// Instrument metadata and presets (D3b). Pure: shared by the browser output and any external controller.

/**
 * Ranges are the sampled ranges; notes outside are folded by octaves.
 * Release: the VCSL files ask for 15 s, which would turn every retrigger and note end into a 15 s fade.
 */
/**
 * Resonant Synth patches (src/vendor/resonant-synth): parameter values by id. Synthesised, not sampled: nothing to
 * download beyond a 42 KB module, and the sustain pedal rings its sympathetic strings. Voiced 2026-12-21 for
 * Tintinnabuli: Part's writing in C418's sound world (quiet, close, soft attacks, long halo).
 */
export const RESONANT_PATCHES = {
  piano: {
    level: 0, hardness: 0.3, brightness: 0.42, velocity_tone: 0.7, contact: 0.3, decay: 6, damping: 0.7, inharmonic: 0.06,
    width: 0.5, release: 2.5, reverb_mix: 0.32, reverb_decay: 4.5, reverb_tone: 0.2, sympathetic: 0.55,
  },
  chime: {
    level: -2, hardness: 0.55, brightness: 0.6, velocity_tone: 0.6, contact: 0.12, decay: 9, damping: 0.45, inharmonic: 0.45,
    width: 0.6, release: 3, reverb_mix: 0.38, reverb_decay: 5.5, reverb_tone: 0.3, sympathetic: 0.35,
  },
} as const;

type Instrument = {
  label: string;
  range: readonly [number, number];
  release: number | undefined;
  gainDb: number;
  /** Set for a Resonant Synth instrument: its patch. Otherwise a sample library. */
  resonant?: Record<string, number>;
};

export const INSTRUMENTS = {
  // gainDb balances the libraries: at the same note and velocity the VCSL marimba and vibraphone measured
  // 5-7 dB below the piano (2026-11-06), so a marimba pattern over piano layers was masked.
  piano: { label: 'piano', range: [21, 108], release: undefined, gainDb: 0 },
  marimba: { label: 'marimba', range: [41, 97], release: 0.3, gainDb: 6 },
  vibraphone: { label: 'vibraphone', range: [53, 89], release: 0.6, gainDb: 4 },
  // Level against the sampled piano not yet matched by ear (2026-12-21): both patches render near -19 LUFS
  // for a tintinnabuli texture at velocity 45-60.
  'resonant piano': { label: 'resonant piano', range: [21, 108], release: undefined, gainDb: 0, resonant: RESONANT_PATCHES.piano },
  'resonant chime': { label: 'resonant chime', range: [36, 96], release: undefined, gainDb: 0, resonant: RESONANT_PATCHES.chime },
} as const satisfies Record<string, Instrument>;
export type InstrumentName = keyof typeof INSTRUMENTS;
/** The sample libraries: Pulse's form recolours layers only among these unless its scope says otherwise. */
export const SAMPLED: InstrumentName[] = ['piano', 'marimba', 'vibraphone'];
export type Routing = Record<string, InstrumentName>;

export const LAYERS = ['pulse', 'bass', 'breath', 'pattern', 'canon', 'doubling'] as const;
export const SOLO_PIANO: Routing = { pulse: 'piano', bass: 'piano', breath: 'piano', pattern: 'piano', canon: 'piano', doubling: 'piano' };
export const ENSEMBLE: Routing = { pulse: 'piano', bass: 'piano', breath: 'vibraphone', pattern: 'marimba', canon: 'marimba', doubling: 'piano' };
