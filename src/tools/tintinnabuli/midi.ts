import { MIDI_CHANNELS, MIDI_PPQ, noteEvents, writeMidiFile } from '../../runtime/midi-file';
import type { Composition } from './compose';

export const SCORE_VOICES = ['M1', 'T1', 'M2', 'T2', 'M3', 'T3'] as const;

/** The visible score, not a recording: its exact musical grid, before sampler timing/velocity variation. */
export function scoreMidi(composition: Composition): Uint8Array<ArrayBuffer> {
  const { events, length, spec } = composition;
  const parts = SCORE_VOICES.flatMap((name, i) => {
    const notes = events.filter((n) => n.layer === name);
    return notes.length ? [{
      name,
      events: notes.flatMap((n) => noteEvents(
        MIDI_CHANNELS[i]!, n.midi, n.velocity, n.pulse * MIDI_PPQ, (n.pulse + n.duration) * MIDI_PPQ,
      )),
    }] : [];
  });
  return writeMidiFile([{ tick: 0, micros: Math.round(60e6 / spec.unitsPerMinute) }], parts, length * MIDI_PPQ);
}
