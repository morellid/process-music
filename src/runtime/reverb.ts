// The room every instrument of a page plays in (D8b): one send, two controls, kept in the browser.

/** `amount` 0..1 is how much is sent to the room; `seconds` is how long it takes to fade by 60 dB. */
export type Room = { amount: number; seconds: number };

export const ROOM_SECONDS = { min: 1, max: 12 } as const;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Send gain: squared, like the volume, so the low end of the slider is fine-grained. */
export const sendGain = (amount: number) => clamp(amount, 0, 1) ** 2;

/**
 * A Resonant patch's own reverb: whole from half way up, fading to nothing below, so that "off" is dry on every
 * instrument. Above half only the room grows.
 */
export const ownReverb = (mix: number, amount: number) => mix * clamp(amount * 2, 0, 1);

/**
 * smplr's Dattorro reverb takes a gain per half turn of its tank, not a time. 0.55 fits the 60 dB fade measured in
 * Chromium from 1.9 to 12 s, within 5% (2026-12-22).
 */
export const decayFor = (seconds: number) => 10 ** (-0.55 / clamp(seconds, ROOM_SECONDS.min, ROOM_SECONDS.max));

/** A stored room, or the page's default for anything missing or malformed. */
export function parseRoom(json: string | null, defaults: Room): Room {
  let stored: Partial<Record<keyof Room, unknown>> | null = null;
  try { stored = JSON.parse(json ?? 'null'); } catch { /* malformed: the default */ }
  const read = (v: unknown, fallback: number, lo: number, hi: number) =>
    (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback);
  return {
    amount: read(stored?.amount, defaults.amount, 0, 1),
    seconds: read(stored?.seconds, defaults.seconds, ROOM_SECONDS.min, ROOM_SECONDS.max),
  };
}

/** The two sliders, for a page's header, beside the volume. Heard at once, on the notes already ringing too. */
export function createRoomControl(output: { setRoom(room: Room): void }, storageKey: string, defaults: Room): HTMLLabelElement[] {
  let room = parseRoom(localStorage.getItem(storageKey), defaults);
  output.setRoom(room);
  const row = (text: string, min: number, max: number, step: number, id: keyof Room, show: (v: number) => string) => {
    const label = Object.assign(document.createElement('label'), { className: 'volume' });
    const input = Object.assign(document.createElement('input'), { type: 'range', min: String(min), max: String(max), step: String(step) });
    input.value = String(room[id]);
    const out = document.createElement('output');
    out.textContent = show(room[id]);
    input.oninput = () => {
      room = { ...room, [id]: Number(input.value) };
      output.setRoom(room);
      out.textContent = show(room[id]);
      localStorage.setItem(storageKey, JSON.stringify(room));
    };
    label.append(`${text} `, input, out);
    return label;
  };
  return [
    row('reverb', 0, 1, 0.01, 'amount', (v) => (v ? `${Math.round(v * 100)}%` : 'off')),
    row('reverb length', ROOM_SECONDS.min, ROOM_SECONDS.max, 0.5, 'seconds', (v) => `${v} s`),
  ];
}
