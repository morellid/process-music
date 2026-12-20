import type { ScheduledNote } from './types';

export type Gate = ScheduledNote & { end: number };

/** Lookahead from the sampler, including cuts when the same instrument/pitch is retriggered. */
export class ScheduledGates {
  private pending: Gate[] = [];
  private latest = new Map<string, Gate>();
  get notes(): readonly Gate[] { return this.pending; }

  note(note: ScheduledNote, voice: string, retriggerTime: number) {
    const previous = this.latest.get(voice);
    if (previous) previous.end = Math.min(previous.end, retriggerTime);
    const gate = { ...note, end: note.time + note.duration };
    this.latest.set(voice, gate);
    this.pending.push(gate);
    return gate;
  }

  prune(now: number) {
    // Keep the lookahead plus the history of the oldest held gate. A later short gate may
    // have retriggered it on the live MIDI channel even after that short gate has ended.
    let since = now;
    for (const n of this.pending) if (n.end >= now) since = Math.min(since, n.time);
    this.pending = this.pending.filter((n) => n.time >= since);
  }

  clear() {
    this.pending = [];
    this.latest.clear();
  }
}
