import { expect, test } from 'vitest';
import { decayFor, ownReverb, parseRoom, sendGain } from './reverb';

test('a longer room decays more slowly and always dies out', () => {
  expect(decayFor(2)).toBeCloseTo(0.531, 2);
  expect(decayFor(12)).toBeGreaterThan(decayFor(4));
  expect(decayFor(1000)).toBe(decayFor(12)); // clamped: a gain of 1 would ring for ever
  expect(decayFor(12)).toBeLessThan(0.95);
});

test('reverb at zero is dry on every instrument; from half up a patch keeps its own reverb', () => {
  expect(ownReverb(0.4, 0)).toBe(0);
  expect(ownReverb(0.4, 0.25)).toBeCloseTo(0.2);
  expect(ownReverb(0.4, 0.5)).toBe(0.4);
  expect(ownReverb(0.4, 1)).toBe(0.4);
  expect(sendGain(0)).toBe(0);
  expect(sendGain(1)).toBe(1);
});

const DEFAULT_ROOM = { amount: 0.5, seconds: 4 };

test('a stored room is clamped, and anything malformed falls back to the default', () => {
  expect(parseRoom('{"amount":0,"seconds":7}', DEFAULT_ROOM)).toEqual({ amount: 0, seconds: 7 });
  expect(parseRoom('{"amount":9,"seconds":99}', DEFAULT_ROOM)).toEqual({ amount: 1, seconds: 12 });
  expect(parseRoom('{"amount":"x"}', DEFAULT_ROOM)).toEqual(DEFAULT_ROOM);
  for (const bad of [null, 'null', '3', '{oops']) expect(parseRoom(bad, DEFAULT_ROOM)).toEqual(DEFAULT_ROOM);
});
