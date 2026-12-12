import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { buildTrie, pack, serialize } from "../src/core/pdt-write.ts";
import { open } from "../src/core/pdt-read.ts";

const TERMS = [
  "あ",
  "あい",
  "あいさつ",
  "あお",
  "い",
  "いえ",
  "うえ",
  "え",
  "お",
  "検索",
  "検索エンジン",
  "検索結果",
  "検査",
  "検査結果",
  "結果",
  "果",
  "abc",
  "abcd",
  "ab",
  "b",
  "bcd",
].sort();

function roundTrip() {
  const p = pack(buildTrie(TERMS));
  return { p, o: open(serialize(p)) };
}

test("pdt: every term resolves to its index", () => {
  const { o } = roundTrip();
  for (const [i, t] of TERMS.entries()) assert.equal(o.lookup(t), i, `lookup(${t})`);
});

test("pdt: non-terms do not resolve", () => {
  const { o } = roundTrip();
  for (const t of ["あいさつする", "検", "けんさく", "zzz", ""])
    assert.equal(o.lookup(t), null, `lookup(${t})`);
});

test("pdt: prefix search", () => {
  const { o } = roundTrip();
  const got = o.prefix("検索").map((i) => TERMS[i]);
  assert.deepEqual(
    got,
    ["検索", "検索エンジン", "検索結果"].sort((a, b) => TERMS.indexOf(a) - TERMS.indexOf(b)),
  );
  assert.deepEqual(
    o
      .prefix("あい")
      .map((i) => TERMS[i])
      .sort(),
    ["あい", "あいさつ"],
  );
  // prefix that ends inside a path label
  const expected = TERMS.filter((t) => t.startsWith("検")).sort(
    (a, b) => TERMS.indexOf(a) - TERMS.indexOf(b),
  );
  assert.deepEqual(
    o.prefix("検").map((i) => TERMS[i]),
    expected,
  );
});

test("pdt: serializes and reopens with the same topology", () => {
  const { p, o } = roundTrip();
  assert.equal(o.nodeCount, p.nodeCount);
  const again = open(serialize(p));
  assert.deepEqual(again.prefix("あ"), o.prefix("あ"));
});
