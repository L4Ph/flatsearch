import { test, expect } from "vite-plus/test";
import { icuTokenizer } from "../src/core/postings.ts";
import { buildAndOpen } from "../src/core/build.ts";
import { createSearch } from "../src/core/search.ts";

const tokenizer = icuTokenizer({ dropParticles: true });

test("tokenizer: a trailing hiragana is not a search term", () => {
  expect(tokenizer.tokenize("制作す")).toEqual(["制作"]);
  expect(tokenizer.tokenize("制作する")).toEqual(["制作", "する"]);
});

test("tokenizer: a lone kanji is kept", () => {
  expect(tokenizer.tokenize("絵を描く")).toEqual(["絵", "描く"]);
});

test("tokenizer: a query of only kana becomes empty", () => {
  expect(tokenizer.tokenize("す")).toEqual([]);
});

test("tokenizer: a browser that splits CJK differently still finds the term", () => {
  // Simulates a browser whose ICU segments 制作 into two characters. The index
  // was built with this machine's segmenter, so the query side must use the
  // index dictionary rather than the browser's opinion.
  const { reader } = buildAndOpen([
    { url: "/a/", title: "制作", lang: "ja", text: "制作の工程について説明します。" },
  ]);
  const charTokenizer = { id: "char", tokenize: (text: string) => text.split("") };
  const hits = createSearch(reader, charTokenizer).search("制作");
  expect(hits[0]?.url).toBe("/a/");
});
