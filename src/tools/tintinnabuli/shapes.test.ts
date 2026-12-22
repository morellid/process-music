import { expect, test } from 'vitest';
import { MODE_CYCLES, PROCESSES } from './model';
import { MORE_SHAPES, sameShape, SHAPES } from './shapes';

test('the ten shapes and the others together are every combination, once', () => {
  const all = [...SHAPES, ...MORE_SHAPES];
  expect(SHAPES).toHaveLength(10);
  expect(all).toHaveLength(PROCESSES.length * MODE_CYCLES.length);
  for (const kind of PROCESSES) for (const modes of MODE_CYCLES) expect(all.filter((s) => sameShape(s, { kind, modes }))).toHaveLength(1);
  expect(new Set(all.map((s) => s.name)).size).toBe(all.length);
});
