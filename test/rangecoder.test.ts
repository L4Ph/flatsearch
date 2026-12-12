import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { RangeEncoder, RangeDecoder } from "../research/rangecoder.ts";

test("rangecoder: skewed binary symbols", () => {
  const bits: number[] = [];
  let s = 12345;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 5000; i++) bits.push(rnd() < 0.02 ? 1 : 0);

  const enc = new RangeEncoder();
  for (const b of bits) enc.encode(b === 1 ? 98 : 0, b === 1 ? 2 : 98, 100);
  const bytes = enc.finish();

  const dec = new RangeDecoder(bytes);
  for (const expected of bits) {
    const sym = dec.peek(100);
    const bit = sym >= 98 ? 1 : 0;
    assert.equal(bit, expected);
    dec.update(bit === 1 ? 98 : 0, bit === 1 ? 2 : 98);
  }
});

test("rangecoder: many-way uniform symbols", () => {
  const syms: number[] = [];
  let s = 999;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 2000; i++) syms.push(Math.floor(rnd() * 470));

  const enc = new RangeEncoder();
  for (const v of syms) enc.encode(v, 1, 470);
  const bytes = enc.finish();

  const dec = new RangeDecoder(bytes);
  for (const expected of syms) {
    const v = dec.peek(470);
    assert.equal(v, expected);
    dec.update(v, 1);
  }
});
