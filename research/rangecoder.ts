/**
 * Range coder (LZMA-style) for symbols with an explicit cumulative frequency
 * split. Unlike a Huffman or Rice code this spends a fractional number of bits
 * per symbol, which is what enumerative position coding needs.
 *
 * `total` must stay well below 2^16 so that `range / total` cannot underflow.
 */
const TOP = 0x1000000; // 2^24

export class RangeEncoder {
  private low = 0;
  private range = 0xffffffff;
  private cache = 0;
  private cacheSize = 1;
  private out: number[] = [];

  private shiftLow() {
    if (this.low < 0xff000000 || this.low >= 0x100000000) {
      const carry = this.low >= 0x100000000 ? 1 : 0;
      this.out.push((this.cache + carry) & 0xff);
      for (let i = 1; i < this.cacheSize; i++) this.out.push((0xff + carry) & 0xff);
      this.cache = Math.floor(this.low / 0x1000000) & 0xff;
      this.cacheSize = 0;
    }
    this.cacheSize++;
    this.low = (this.low % 0x1000000) * 256;
  }

  /** Encodes a symbol occupying [cum, cum + freq) of [0, total). */
  encode(cum: number, freq: number, total: number) {
    const r = Math.floor(this.range / total);
    this.low += cum * r;
    this.range = r * freq;
    while (this.range < TOP) {
      this.range *= 256;
      this.shiftLow();
    }
  }

  finish(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shiftLow();
    return Uint8Array.from(this.out);
  }
}

export class RangeDecoder {
  private range = 0xffffffff;
  private code = 0;
  private pos = 0;
  private readonly buf: Uint8Array;

  constructor(buf: Uint8Array) {
    this.buf = buf;
    for (let i = 0; i < 5; i++) this.code = this.code * 256 + this.next();
  }

  private next(): number {
    return this.pos < this.buf.length ? this.buf[this.pos++] : 0;
  }

  /** Returns the symbol index in [0, total); must be followed by `update`. */
  peek(total: number): number {
    this.range = Math.floor(this.range / total);
    return Math.min(total - 1, Math.floor(this.code / this.range));
  }

  update(cum: number, freq: number) {
    this.code -= cum * this.range;
    this.range *= freq;
    while (this.range < TOP) {
      this.code = this.code * 256 + this.next();
      this.range *= 256;
    }
  }
}
