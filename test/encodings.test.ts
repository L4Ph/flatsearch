import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { ENCODERS, roundTrip } from "../research/encodings.ts";

function sample(max: number, count: number, seed: number): number[] {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const set = new Set<number>();
  while (set.size < Math.min(count, max + 1)) set.add(Math.floor(rnd() * (max + 1)));
  return [...set].sort((a, b) => a - b);
}

for (const enc of ENCODERS) {
  test(`${enc.id}: round-trips random sorted lists`, () => {
    const cases: Array<[number, number]> = [
      [0, 1],
      [1, 1],
      [10, 1],
      [10, 5],
      [149, 1],
      [149, 20],
      [149, 149],
      [100_000, 3],
      [100_000, 500],
      [1_000_000, 128],
      [1_000_000, 129],
    ];
    for (const [max, count] of cases) {
      for (let seed = 1; seed <= 5; seed++) {
        const values = sample(max, count, seed * 7919);
        assert.ok(
          roundTrip(enc, values, { count: values.length, max }),
          `${enc.id} max=${max} n=${values.length}`,
        );
      }
    }
  });

  test(`${enc.id}: round-trips dense lists`, () => {
    for (const max of [63, 64, 149, 255, 1000]) {
      const values = Array.from({ length: max + 1 }, (_, i) => i);
      assert.ok(roundTrip(enc, values, { count: values.length, max }));
    }
  });
}
