import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { buildDawg, serialize, open } from "../research/dawg.ts";

const TERMS = [
  "検索",
  "検索エンジン",
  "検索結果",
  "検査",
  "検査結果",
  "結果",
  "果",
  "あ",
  "あい",
  "あいさつ",
  "abc",
  "abcd",
].sort();

function rt() {
  const d = buildDawg(TERMS);
  return { d, o: open(serialize(d)) };
}

test("dawg: every term is accepted", () => {
  const { o } = rt();
  for (const t of TERMS) assert.ok(o.has(t), t);
});

test("dawg: non-terms are rejected", () => {
  const { o } = rt();
  for (const t of ["検", "検索エ", "結果検", "zzz", "abcdx", ""]) assert.ok(!o.has(t), t);
});

test("dawg: minimisation shares suffixes", () => {
  const { d } = rt();
  assert.ok(d.edges.length < TERMS.join("").length, `states ${d.edges.length}`);
});

test("dawg: completions", () => {
  const { o } = rt();
  assert.deepEqual(o.completions("あい").sort(), ["あい", "あいさつ"]);
  assert.deepEqual(
    o.completions("検").sort(),
    ["検索", "検索エンジン", "検索結果", "検査", "検査結果"].sort(),
  );
});
