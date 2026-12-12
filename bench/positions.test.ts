import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodePositions, decodePositions, type PositionGroups } from '../src/positions.ts';

function sample(length: number, k: number, seed: number): number[] {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const set = new Set<number>();
  while (set.size < k) set.add(1 + Math.floor(rnd() * length));
  return [...set].sort((a, b) => a - b);
}

test('positions: round-trips', () => {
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

test('positions: many groups share one stream', () => {
  const groups: PositionGroups[] = [];
  for (let i = 0; i < 50; i++) {
    const length = 100 + i * 13;
    const k = 1 + (i % 5);
    groups.push({ positions: sample(length, k, i + 1), length });
  }
  const enc = encodePositions(groups);
  const lengths = groups.map((g) => g.length);
  const got = decodePositions(enc.counts, enc.bits, lengths, groups.map((_, i) => i));
  for (let i = 0; i < groups.length; i++) assert.deepEqual(got[i], groups[i].positions, `group ${i}`);
});
