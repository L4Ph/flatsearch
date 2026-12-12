/** LEB128 and bit-width helpers for non-negative integers. */

export function writeVarint(out: number[], value: number) {
  while (value >= 0x80) {
    out.push((value & 0x7f) | 0x80);
    value >>>= 7;
  }
  out.push(value);
}

export class VarintReader {
  private pos = 0;
  private readonly buf: Uint8Array;
  constructor(buf: Uint8Array) {
    this.buf = buf;
  }
  read(): number {
    let shift = 0;
    let value = 0;
    for (;;) {
      const b = this.pos < this.buf.length ? this.buf[this.pos++] : 0;
      value |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return value >>> 0;
      shift += 7;
      if (shift > 28) throw new Error("varint too long");
    }
  }
  get offset() {
    return this.pos;
  }
  seek(pos: number) {
    this.pos = pos;
  }
}

export function bitsNeeded(max: number): number {
  let w = 0;
  while (max > 0) {
    w++;
    max >>>= 1;
  }
  return w;
}

export function log2(x: number): number {
  return Math.log2(x);
}
