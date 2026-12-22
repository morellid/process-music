// The shape of the melody as one choice (D6c): how long each phrase is and which way it walks, together.
// Ten named shapes are offered first; the other combinations stay reachable. The ids and names are shared with
// Tintinnabuli Arp (core/include/tinti/shapes.h there): change them in both.
import { MODE_CYCLES, PROCESSES, type Mode, type Process, type TVoice } from './model';

export type Shape = { name: string; kind: Process['kind']; modes: Mode[] };

export const SHAPES: Shape[] = [
  { name: 'opening up', kind: 'additive', modes: [1] },
  { name: 'opening both ways', kind: 'additive', modes: [1, 3] },
  { name: 'reaching home', kind: 'additive', modes: [4] },
  { name: 'settling', kind: 'subtractive', modes: [2] },
  { name: 'closing in', kind: 'subtractive', modes: [1, 3] },
  { name: 'swell up', kind: 'arch', modes: [1] },
  { name: 'swell both ways', kind: 'arch', modes: [1, 3] },
  { name: 'hills', kind: 'fixed', modes: [1, 2] },
  { name: 'valleys', kind: 'fixed', modes: [4, 3] },
  { name: 'waves', kind: 'fixed', modes: [1, 2, 3, 4] },
];

const LENGTHS: Record<Process['kind'], string> = { additive: 'grow', subtractive: 'shrink', arch: 'swell', fixed: 'stay' };
const WALKS: Record<string, string> = {
  '1': 'climb', '2': 'fall home', '3': 'sink', '4': 'rise home', '1,3': 'climb, sink', '2,4': 'fall, rise', '1,2': 'peak', '4,3': 'valley', '1,2,3,4': 'all four',
};

export const sameShape = (a: Pick<Shape, 'kind' | 'modes'>, b: Pick<Shape, 'kind' | 'modes'>) => a.kind === b.kind && a.modes.join() === b.modes.join();

/** Every other combination of phrase lengths and modes, named by its two halves. */
export const MORE_SHAPES: Shape[] = PROCESSES.flatMap((kind) => MODE_CYCLES.map((modes) => ({ name: `${LENGTHS[kind]}: ${WALKS[modes.join()]}`, kind, modes })))
  .filter((shape) => !SHAPES.some((s) => sameShape(s, shape)));

/** The name of a shape, one of the ten or not. */
export const shapeName = (shape: Pick<Shape, 'kind' | 'modes'>) => [...SHAPES, ...MORE_SHAPES].find((s) => sameShape(s, shape))?.name ?? shape.kind;

/** Where the T voice answers, in words: above, far above, below... */
export const bellName = ({ side, position }: TVoice) => `${position === 2 ? 'far ' : ''}${{ superior: 'above', inferior: 'below', alternating: 'both' }[side]}`;
