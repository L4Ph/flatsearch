/** MSB-first bit writer. Grows a byte array; `finish` pads the tail with zeros. */
export class BitWriter {
  private buf = new Uint8Array(1024);
  private len = 0;
  private cur = 0;
  private bits = 0;

  private grow(n: number) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }

  writeBit(bit: number) {
    this.cur = (this.cur << 1) | (bit & 1);
    if (++this.bits === 8) {
      this.grow(1);
      this.buf[this.len++] = this.cur;
      this.cur = 0;
      this.bits = 0;
    }
  }

  writeBits(value: number, width: number) {
    for (let i = width - 1; i >= 0; i--) this.writeBit((value >>> i) & 1);
  }

  /** `zeros` zero bits followed by a one. */
  writeUnary(zeros: number) {
    for (let i = 0; i < zeros; i++) this.writeBit(0);
    this.writeBit(1);
  }

  writeBytes(bytes: Uint8Array) {
    if (this.bits === 0) {
      this.grow(bytes.length);
      this.buf.set(bytes, this.len);
      this.len += bytes.length;
      return;
    }
    for (const b of bytes) this.writeBits(b, 8);
  }

  get byteLength() {
    return this.len + (this.bits > 0 ? 1 : 0);
  }

  finish(): Uint8Array {
    if (this.bits > 0) {
      this.grow(1);
      this.buf[this.len++] = this.cur << (8 - this.bits);
      this.cur = 0;
      this.bits = 0;
    }
    return this.buf.slice(0, this.len);
  }
}

/** Mirror of BitWriter. Reading past the end yields zeros. */
export class BitReader {
  private pos = 0;
  private cur = 0;
  private bits = 0;
  private readonly buf: Uint8Array;
  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  readBit(): number {
    if (this.bits === 0) {
      this.cur = this.pos < this.buf.length ? this.buf[this.pos] : 0;
      this.pos++;
      this.bits = 8;
    }
    const bit = (this.cur >>> 7) & 1;
    this.cur = (this.cur << 1) & 0xff;
    this.bits--;
    return bit;
  }

  readBits(width: number): number {
    let v = 0;
    for (let i = 0; i < width; i++) v = (v << 1) | this.readBit();
    return v;
  }

  /** Reads zeros until a one; returns the zero count. */
  readUnary(): number {
    let n = 0;
    while (this.readBit() === 0) n++;
    return n;
  }
}

/** LEB128 for non-negative integers. */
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
