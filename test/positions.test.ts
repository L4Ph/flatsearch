import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { encodePositions, decodePositions, type PositionGroups } from "../research/positions.ts";

function sample(length: number, k: number, seed: number): number[] {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const set = new Set<number>();
  while (set.size < k) set.add(1 + Math.floor(rnd() * length));
  return [...set].sort((a, b) => a - b);
}

test("positions: round-trips", () => {
  const cases: Array<[number, number]> = [
    [1, 1],
    [10, 1],
    [10, 10],
    [500, 1],
    [500, 3],
    [500, 40],
    [5000, 7],
    [5000, 500],
  ];
  for (const [length, k] of cases) {
    for (let seed = 1; seed <= 4; seed++) {
      const groups: PositionGroups[] = [{ positions: sample(length, k, seed * 7919), length }];
      const enc = encodePositions(groups);
      const got = decodePositions(enc.counts, enc.bits, [length], [0]);
      assert.deepEqual(got[0], groups[0].positions, `L=${length} k=${k} seed=${seed}`);
    }
  }
});

test("positions: many groups share one stream", () => {
  const groups: PositionGroups[] = [];
  for (let i = 0; i < 50; i++) {
    const length = 100 + i * 13;
    const k = 1 + (i % 5);
    groups.push({ positions: sample(length, k, i + 1), length });
  }
  const enc = encodePositions(groups);
  const lengths = groups.map((g) => g.length);
  const got = decodePositions(
    enc.counts,
    enc.bits,
    lengths,
    groups.map((_, i) => i),
  );
  for (let i = 0; i < groups.length; i++)
    assert.deepEqual(got[i], groups[i].positions, `group ${i}`);
});

import { encodePositionsEnum, decodePositionsEnum } from "../research/positions.ts";

test("positions: enumerative round-trips", () => {
  const cases: Array<[number, number]> = [
    [1, 1],
    [10, 1],
    [10, 10],
    [500, 1],
    [500, 3],
    [500, 40],
    [2000, 7],
    [2000, 200],
  ];
  for (const [length, k] of cases) {
    for (let seed = 1; seed <= 3; seed++) {
      const groups: PositionGroups[] = [{ positions: sample(length, k, seed * 7919), length }];
      const enc = encodePositionsEnum(groups);
      const got = decodePositionsEnum(enc.counts, enc.bits, [length], [0]);
      assert.deepEqual(got[0], groups[0].positions, `L=${length} k=${k} seed=${seed}`);
    }
  }
});

test("positions: enumerative many groups", () => {
  const groups: PositionGroups[] = [];
  for (let i = 0; i < 40; i++) {
    const length = 80 + i * 37;
    const k = 1 + (i % 7);
    groups.push({ positions: sample(length, k, i + 3), length });
  }
  const enc = encodePositionsEnum(groups);
  const got = decodePositionsEnum(
    enc.counts,
    enc.bits,
    groups.map((g) => g.length),
    groups.map((_, i) => i),
  );
  for (let i = 0; i < groups.length; i++)
    assert.deepEqual(got[i], groups[i].positions, `group ${i}`);
});

test("positions: enumerative uses each group own document length", () => {
  const lengths = [40, 900, 15, 300];
  const groups: PositionGroups[] = [
    { positions: sample(40, 2, 11), length: 40 },
    { positions: sample(900, 5, 12), length: 900 },
    { positions: sample(15, 1, 13), length: 15 },
    { positions: sample(300, 9, 14), length: 300 },
  ];
  // encode in one order, decode in a different doc order
  const order = [3, 0, 2, 1];
  const enc = encodePositionsEnum(order.map((i) => groups[i]));
  const got = decodePositionsEnum(enc.counts, enc.bits, lengths, order);
  for (let j = 0; j < order.length; j++)
    assert.deepEqual(got[j], groups[order[j]].positions, `group ${order[j]}`);
});
