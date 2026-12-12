import { BitReader, BitWriter } from "../src/core/bits.ts";
import { bitsNeeded, writeVarint, VarintReader } from "../src/core/varint.ts";

/**
 * An encoder for one postings list. Every encoding is self-contained given
 * `count` and `max`, which live in the header/dictionary, so no per-list
 * framing is stored.
 *
 * `values` must be non-negative and sorted ascending.
 */
export interface Encoder {
  readonly id: string;
  readonly kind: "sorted" | "any";
  encode(values: number[], ctx: Ctx): Uint8Array;
  decode(bytes: Uint8Array, ctx: Ctx): number[];
}

export interface Ctx {
  /** Number of values in the list. */
  count: number;
  /** Inclusive upper bound of any value (e.g. docCount - 1). */
  max: number;
}

const gapVarints = (values: number[]): number[] => {
  const out: number[] = [];
  let prev = 0;
  for (const v of values) {
    writeVarint(out, v - prev);
    prev = v;
  }
  return out;
};

export const varint: Encoder = {
  id: "vint",
  kind: "any",
  encode(values) {
    return Uint8Array.from(gapVarints(values));
  },
  decode(bytes, ctx) {
    const r = new VarintReader(bytes);
    const out: number[] = [];
    let prev = 0;
    for (let i = 0; i < ctx.count; i++) {
      prev += r.read();
      out.push(prev);
    }
    return out;
  },
};

const FOR_BLOCK = 128;

export const for128: Encoder = {
  id: "for128",
  kind: "any",
  encode(values, ctx) {
    const w = new BitWriter();
    const minBits = bitsNeeded(ctx.max);
    for (let start = 0; start < values.length; start += FOR_BLOCK) {
      const block = values.slice(start, start + FOR_BLOCK);
      let min = block[0];
      let max = block[0];
      for (const v of block) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const maxDelta = max - min;
      const width = bitsNeeded(maxDelta);
      w.writeBits(width, 8);
      w.writeBits(min, minBits);
      for (const v of block) w.writeBits(v - min, width);
    }
    return w.finish();
  },
  decode(bytes, ctx) {
    const r = new BitReader(bytes);
    const minBits = bitsNeeded(ctx.max);
    const out: number[] = [];
    while (out.length < ctx.count) {
      const width = r.readBits(8);
      const min = r.readBits(minBits);
      const n = Math.min(FOR_BLOCK, ctx.count - out.length);
      for (let i = 0; i < n; i++) out.push(min + r.readBits(width));
    }
    return out;
  },
};

export const eliasFano: Encoder = {
  id: "ef",
  kind: "sorted",
  encode(values, ctx) {
    const n = values.length;
    const U = ctx.max + 1;
    const L = n === 0 || U <= n ? 0 : Math.floor(Math.log2(U / n));
    const w = new BitWriter();
    for (const v of values) w.writeBits(v & ((1 << L) - 1), L);
    let prevHigh = 0;
    for (const v of values) {
      const high = v >>> L;
      w.writeUnary(high - prevHigh);
      prevHigh = high;
    }
    return w.finish();
  },
  decode(bytes, ctx) {
    const n = ctx.count;
    const U = ctx.max + 1;
    const L = n === 0 || U <= n ? 0 : Math.floor(Math.log2(U / n));
    const r = new BitReader(bytes);
    const lows: number[] = [];
    for (let i = 0; i < n; i++) lows.push(r.readBits(L));
    const out: number[] = [];
    let high = 0;
    for (let i = 0; i < n; i++) {
      high += r.readUnary();
      out.push((high << L) | lows[i]);
    }
    return out;
  },
};

export const interpolative: Encoder = {
  id: "interp",
  kind: "sorted",
  encode(values, ctx) {
    const w = new BitWriter();
    const enc = (lo: number, hi: number, i: number, j: number) => {
      if (i >= j) return;
      const mid = (i + j) >> 1;
      const low = lo + (mid - i);
      const high = hi - (j - 1 - mid);
      if (high < low) throw new Error(`interp: bad range ${low}..${high}`);
      const width = bitsNeeded(high - low);
      w.writeBits(values[mid] - low, width);
      enc(lo, values[mid] - 1, i, mid);
      enc(values[mid] + 1, hi, mid + 1, j);
    };
    enc(0, ctx.max, 0, values.length);
    return w.finish();
  },
  decode(bytes, ctx) {
    const r = new BitReader(bytes);
    const out = Array.from<number>({ length: ctx.count });
    const dec = (lo: number, hi: number, i: number, j: number) => {
      if (i >= j) return;
      const mid = (i + j) >> 1;
      const low = lo + (mid - i);
      const high = hi - (j - 1 - mid);
      const width = bitsNeeded(high - low);
      const v = low + r.readBits(width);
      out[mid] = v;
      dec(lo, v - 1, i, mid);
      dec(v + 1, hi, mid + 1, j);
    };
    dec(0, ctx.max, 0, ctx.count);
    return out;
  },
};

export const bitmap: Encoder = {
  id: "bmap",
  kind: "any",
  encode(values, ctx) {
    const bits = new Uint8Array(Math.ceil((ctx.max + 1) / 8));
    for (const v of values) bits[v >> 3] |= 1 << (v & 7);
    return bits;
  },
  decode(bytes, ctx) {
    const out: number[] = [];
    for (let v = 0; v <= ctx.max && out.length < ctx.count; v++) {
      if (bytes[v >> 3] & (1 << (v & 7))) out.push(v);
    }
    return out;
  },
};

export const ENCODERS: Encoder[] = [varint, for128, eliasFano, interpolative, bitmap];
export const BY_ID = new Map(ENCODERS.map((e) => [e.id, e]));

export function roundTrip(enc: Encoder, values: number[], ctx: Ctx): boolean {
  const got = enc.decode(enc.encode(values, ctx), ctx);
  return got.length === values.length && got.every((v, i) => v === values[i]);
}
