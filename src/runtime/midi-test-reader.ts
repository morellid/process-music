import { expect } from 'vitest';

// Independent SMF reader: validates chunk lengths, deltas and explicit note-off messages.
export function parseMidi(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number, len: number) => new TextDecoder().decode(bytes.subarray(at, at + len));
  expect(text(0, 4)).toBe('MThd');
  expect(view.getUint32(4)).toBe(6);
  const format = view.getUint16(8);
  const count = view.getUint16(10);
  const ppq = view.getUint16(12);
  let i = 14;
  function variable() {
    let n = 0, byte: number;
    do {
      byte = view.getUint8(i++);
      n = (n << 7) + (byte & 127);
    } while (byte & 128);
    return n;
  }
  const tracks = Array.from({ length: count }, () => {
    expect(text(i, 4)).toBe('MTrk');
    const end = i + 8 + view.getUint32(i + 4);
    i += 8;
    let tick = 0, name = '', ended = false;
    const tempos: [number, number][] = [];
    const notes: { tick: number; on: boolean; midi: number; velocity: number; channel: number }[] = [];
    while (i < end) {
      expect(ended).toBe(false);
      tick += variable();
      const status = view.getUint8(i++);
      if (status === 0xff) {
        const kind = view.getUint8(i++);
        const len = variable();
        if (kind === 3) name = text(i, len);
        if (kind === 0x51) {
          expect(len).toBe(3);
          tempos.push([tick, 256 * view.getUint16(i) + view.getUint8(i + 2)]);
        }
        if (kind === 0x2f) ended = true;
        i += len;
      } else {
        expect([0x80, 0x90]).toContain(status & 0xf0);
        const midi = view.getUint8(i++), velocity = view.getUint8(i++);
        notes.push({ tick, on: (status & 0xf0) === 0x90, midi, velocity, channel: status & 15 });
      }
    }
    expect(ended).toBe(true);
    expect(i).toBe(end);
    return { name, tempos, notes, end: tick };
  });
  expect(i).toBe(bytes.length);
  return { format, ppq, tracks };
}
