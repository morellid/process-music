// Instrument metadata and presets (D3b). Pure: shared by the browser output and any external controller.

/**
 * Ranges are the sampled ranges; notes outside are folded by octaves.
 * Release: the VCSL files ask for 15 s, which would turn every retrigger and note end into a 15 s fade.
 */
/**
 * Resonant Synth patches (src/vendor/resonant-synth): parameter values by id. Synthesised, not sampled: nothing to
 * download beyond a 42 KB module, and the sustain pedal rings its sympathetic strings. Voiced 2026-12-21 for
 * Tintinnabuli: Part's writing in C418's sound world (quiet, close, soft attacks, long halo).
 *
 * Davide's feedback (2026-12-21): the patches must differ enough to tell the voices apart, and stay nearly harmonic
 * (inharmonic <= 0.06; velocity adds up to 0.06 more) so the harmony reads. Two families: singing patches for M
 * (voice, piano, felt) and struck ones for T (chime, glass, harp). They differ in attack (hardness, contact), in how
 * the overtones die (damping) and in length (decay), not in tuning.
 *
 * Warm, not bright (Davide, 2026-12-21, on a brighter first try: "troppi acuti, sempre... prima era più caldo"):
 * brightness <= 0.55 and moderate hardness on the struck patches. `level` matches loudness: on the same stepwise
 * line (velocity 0.47) in the C3, A4 and A5 octaves, each patch averages within 0.5 dB of the piano (resonant-render
 * 543de50). That needs resonant-synth PR #9, whose mallet partly follows the pitch: before it a soft patch lost
 * 15-30 dB in the treble; now the soft ones still taper, warmly (10-15 dB down at E6). The softest patch is hardness
 * 0.18: at 0.08 it measured 10 dB under the piano, and level stops at +6.
 * Only the piano-like patches ring sympathetic strings: they cost CPU, and one halo per piece is enough.
 */
export const RESONANT_PATCHES = {
  voice: {
    level: 2.2, hardness: 0.18, brightness: 0.5, velocity_tone: 0.4, contact: 0.03, decay: 12, damping: 0.25, inharmonic: 0,
    width: 0.4, release: 3, reverb_mix: 0.3, reverb_decay: 5, reverb_tone: 0.25, sympathetic: 0,
  },
  piano: {
    level: 0, hardness: 0.3, brightness: 0.42, velocity_tone: 0.7, contact: 0.3, decay: 6, damping: 0.7, inharmonic: 0.04,
    width: 0.5, release: 2.5, reverb_mix: 0.32, reverb_decay: 4.5, reverb_tone: 0.2, sympathetic: 0.55,
  },
  felt: {
    level: 3.3, hardness: 0.2, brightness: 0.42, velocity_tone: 0.5, contact: 0.45, decay: 5, damping: 0.85, inharmonic: 0.02,
    width: 0.5, release: 1.5, reverb_mix: 0.3, reverb_decay: 4, reverb_tone: 0.15, sympathetic: 0.4,
  },
  chime: {
    level: -3.6, hardness: 0.45, brightness: 0.45, velocity_tone: 0.6, contact: 0.1, decay: 9, damping: 0.5, inharmonic: 0.06,
    width: 0.6, release: 3, reverb_mix: 0.38, reverb_decay: 5.5, reverb_tone: 0.3, sympathetic: 0,
  },
  glass: {
    level: -3.6, hardness: 0.6, brightness: 0.55, velocity_tone: 0.5, contact: 0.04, decay: 6, damping: 0.3, inharmonic: 0.02,
    width: 0.8, release: 2.5, reverb_mix: 0.4, reverb_decay: 6, reverb_tone: 0.4, sympathetic: 0,
  },
  harp: {
    level: -0.7, hardness: 0.5, brightness: 0.45, velocity_tone: 0.7, contact: 0.15, decay: 3, damping: 0.6, inharmonic: 0.03,
    width: 0.6, release: 1, reverb_mix: 0.3, reverb_decay: 4, reverb_tone: 0.25, sympathetic: 0,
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
  // gainDb -1.5: a three-voice canon on six Resonant patches rendered -17.5 LUFS (2026-12-21, against -18.5 LUFS
  // for the same piece on one Resonant piano before), so the family sits 1.5 dB lower.
  // Level against the sampled piano not yet matched by ear.
  'resonant voice': { label: 'resonant voice', range: [36, 96], release: undefined, gainDb: -1.5, resonant: RESONANT_PATCHES.voice },
  'resonant piano': { label: 'resonant piano', range: [21, 108], release: undefined, gainDb: -1.5, resonant: RESONANT_PATCHES.piano },
  'resonant felt': { label: 'resonant felt', range: [21, 96], release: undefined, gainDb: -1.5, resonant: RESONANT_PATCHES.felt },
  'resonant chime': { label: 'resonant chime', range: [36, 96], release: undefined, gainDb: -1.5, resonant: RESONANT_PATCHES.chime },
  'resonant glass': { label: 'resonant glass', range: [48, 108], release: undefined, gainDb: -1.5, resonant: RESONANT_PATCHES.glass },
  'resonant harp': { label: 'resonant harp', range: [28, 103], release: undefined, gainDb: -1.5, resonant: RESONANT_PATCHES.harp },
} as const satisfies Record<string, Instrument>;
export type InstrumentName = keyof typeof INSTRUMENTS;
/**
 * Resonant families, in order: the singing patches (for melodic lines) and the struck ones. Tintinnabuli gives each
 * canon voice the next patch of its family, so voices are told apart by timbre as well as by register.
 */
export const RESONANT_FAMILIES: readonly (readonly InstrumentName[])[] = [
  ['resonant voice', 'resonant piano', 'resonant felt'],
  ['resonant chime', 'resonant glass', 'resonant harp'],
];
/** The sample libraries: Pulse's form recolours layers only among these unless its scope says otherwise. */
export const SAMPLED: InstrumentName[] = ['piano', 'marimba', 'vibraphone'];
export type Routing = Record<string, InstrumentName>;

export const LAYERS = ['pulse', 'bass', 'breath', 'pattern', 'canon', 'doubling'] as const;
export const SOLO_PIANO: Routing = { pulse: 'piano', bass: 'piano', breath: 'piano', pattern: 'piano', canon: 'piano', doubling: 'piano' };
export const ENSEMBLE: Routing = { pulse: 'piano', bass: 'piano', breath: 'vibraphone', pattern: 'marimba', canon: 'marimba', doubling: 'piano' };
