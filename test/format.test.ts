import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { buildAndOpen } from "../src/core/build.ts";
import { createSearch } from "../src/core/search.ts";
import type { SourceDoc } from "../src/core/format.ts";

const DOCS: SourceDoc[] = [
  {
    url: "/guide/start/",
    title: "はじめかた",
    lang: "ja",
    text: "検索エンジンの設計について説明します。転置インデックスと圧縮の話です。",
  },
  {
    url: "/guide/index/",
    title: "インデックスの構造",
    lang: "ja",
    text: "転置インデックスは単語から文書への対応を表します。差分符号化で小さくなります。",
  },
  {
    url: "/guide/compress/",
    title: "圧縮の話",
    lang: "ja",
    text: "可変長整数とブロック圧縮を使って転送量を削減します。",
  },
  {
    url: "/en/guide/",
    title: "Guide",
    lang: "en",
    text: "A guide to building a search index for static sites.",
  },
];

test("format: postings survive a build/open round trip", () => {
  const { reader } = buildAndOpen(DOCS);
  assert.equal(reader.docCount, DOCS.length);
  const ids = reader.postings("転置");
  assert.ok(ids && ids.length >= 2, "transfer term should hit at least two docs");
  assert.equal(reader.doc(0).url, "/guide/start/");
  assert.equal(reader.text(1).includes("差分符号化"), true);
});

test("format: completions reconstruct term strings from the trie", () => {
  const { reader } = buildAndOpen(DOCS);
  const got = reader.completions("転置");
  assert.ok(got.includes("転置"), `got ${JSON.stringify(got)}`);
});

test("search: ranks the document that contains every term first", () => {
  const { reader } = buildAndOpen(DOCS);
  const search = createSearch(reader);
  const hits = search.search("転置 圧縮");
  assert.ok(hits.length > 0);
  // /guide/start/ is the only page with both terms in its body
  assert.equal(hits[0].url, "/guide/start/");
  assert.ok(hits[0].excerpt.includes("<mark>"));
});

test("search: quoted phrase drops documents without the phrase", () => {
  const { reader } = buildAndOpen(DOCS);
  const search = createSearch(reader);
  const hits = search.search('"転置 インデックス"');
  assert.ok(hits.length > 0);
  for (const h of hits) assert.ok(h.url !== "/guide/compress/");
});

test("search: unknown terms return nothing", () => {
  const { reader } = buildAndOpen(DOCS);
  const search = createSearch(reader);
  assert.deepEqual(search.search("存在しない語"), []);
});

test("build: no positions by default, text on", () => {
  const { result, reader } = buildAndOpen(DOCS);
  assert.equal(reader.flags & 1, 1, "text flag");
  assert.equal(reader.flags & 2, 0, "positions flag");
  assert.ok(result.stats.total > 0);
});
