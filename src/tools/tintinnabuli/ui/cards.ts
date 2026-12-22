// Pictures for the next-piece cards: each option drawn as what it does, by the same rules that compose the piece.
// Pure: every function returns SVG markup, without text (the card's label names it).
import { INSTRUMENTS, type InstrumentName } from '../../../runtime/routing';
import { mPhrase, phraseLengths, tNote } from '../compose';
import type { TVoice } from '../model';
import type { Shape } from '../shapes';
import { VOICE_COLOURS } from './score';

const M = VOICE_COLOURS[0]!, T = '#4a7f99';
const n = (v: number) => String(Math.round(v * 10) / 10);
const dot = (x: number, y: number, r: number, fill = M) => `<circle cx="${n(x)}" cy="${n(y)}" r="${r}" fill="${fill}"/>`;
const line = (points: [number, number][], stroke = M, width = 1.2) =>
  `<polyline points="${points.map(([x, y]) => `${n(x)},${n(y)}`).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round"/>`;
const svg = (w: number, h: number, body: string) => `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false">${body}</svg>`;

const PHRASE = 4; // the cards draw every shape at the same length: "longest phrase" is its own control

/** All the phrases of a shape around the home note (dotted). */
export function shapeCard({ kind, modes }: Shape): string {
  const w = 190, h = 62, lengths = phraseLengths({ kind, n: PHRASE });
  const units = lengths.reduce((sum, length) => sum + length + 1, 0), dx = w / units;
  let at = 0, body = `<line x1="0" y1="${h / 2}" x2="${w}" y2="${h / 2}" stroke="#7f8c80" stroke-dasharray="2 3"/>`;
  lengths.forEach((length, k) => {
    const points = mPhrase(0, modes[k % modes.length]!, length).map((step, j): [number, number] => [(at + j + 0.75) * dx, h / 2 - step * 8]);
    body += line(points) + points.map(([x, y]) => dot(x, y, 2.8)).join('');
    at += length + 1;
  });
  return svg(w, h, body);
}

/** Five rising M notes, each with its T note. */
export function bellCard(t: TVoice): string {
  const y = (step: number) => 40 - step * 3.4;
  return svg(70, 60, mPhrase(0, 1, 5).map((m, j) => {
    const x = 9 + j * 13, bell = tNote(m, 0, t, j);
    return `<line x1="${x}" y1="${n(y(m))}" x2="${x}" y2="${n(y(bell))}" stroke="${T}" stroke-width="1"/>${dot(x, y(m), 3)}${dot(x, y(bell), 2.7, T)}`;
  }).join(''));
}

/** One row per voice: the same line, stretched by its speed, all ending together. */
export function canonCard(speeds: number[]): string {
  const w = 100, h = 58, slowest = Math.max(...speeds), row = h / speeds.length;
  return svg(w, h, speeds.map((speed, v) => {
    const laps = slowest / speed, lap = w / laps;
    return Array.from({ length: laps }, (_, r) =>
      line([0, 1, 2, 0, -1, -2, 0].map((step, j): [number, number] => [r * lap + 2 + (j * (lap - 5)) / 6, (v + 0.5) * row - step * Math.min(row / 5, 4)]), VOICE_COLOURS[v], laps < 4 ? 2.2 : 1.6)).join('');
  }).join(''));
}

/** Rough envelopes of the sample libraries; a Resonant patch is drawn from its own parameters. */
const SAMPLED: Partial<Record<InstrumentName, { decay: number; hardness: number }>> = {
  piano: { decay: 5, hardness: 0.6 }, marimba: { decay: 0.8, hardness: 0.7 }, vibraphone: { decay: 4, hardness: 0.35 },
};

/** The envelope of one note over four seconds: a soft mallet swells in, a hard one starts at once. */
export function soundCard(name: InstrumentName, colour: string): string {
  const { decay, hardness } = 'resonant' in INSTRUMENTS[name] ? (INSTRUMENTS[name] as { resonant: { decay: number; hardness: number } }).resonant : SAMPLED[name]!;
  const attack = 0.45 * (1 - hardness) ** 2, w = 84, h = 32, points: [number, number][] = [];
  for (let x = 0; x <= w; x += 2) {
    const s = (x / w) * 4;
    points.push([x, (h / 2 - 1) * Math.min(1, s / attack + 0.05) * Math.exp((-3 * s) / decay)]);
  }
  const outline = [...points.map(([x, a]) => `${n(x)},${n(h / 2 - a)}`), ...points.reverse().map(([x, a]) => `${n(x)},${n(h / 2 + a)}`)].join(' ');
  return svg(w, h, `<polygon points="${outline}" fill="${colour}"/>`);
}

/** As many rising notes as the longest phrase has. */
export const lengthPicture = (count: number) => svg(100, 40, Array.from({ length: count }, (_, i) => dot(50 + (i - (count - 1) / 2) * 9.5, 20 - (i - (count - 1) / 2) * 3.2, 3.6)).join(''));

/** Two phrases and the gap between them. */
export function breathPicture(units: number): string {
  const gap = units * 11;
  return svg(100, 40, `<rect x="${50 - gap / 2}" y="8" width="${gap}" height="24" fill="#b9cfc0"/>${[0, 1].map((i) => dot(50 - gap / 2 - 9 - i * 12, 20, 4) + dot(50 + gap / 2 + 9 + i * 12, 20, 4)).join('')}`);
}

/** Notes ringing on under each other, or stopping. */
export const pedalPicture = (on: boolean) => svg(84, 32, [0, 1, 2, 3].map((i) =>
  `<rect x="${6 + i * 18}" y="${3 + i * 7}" width="${on ? 74 - i * 18 : 14}" height="4" rx="2" fill="${M}" opacity="0.35"/>${dot(6 + i * 18, 5 + i * 7, 3.4)}`).join(''));
