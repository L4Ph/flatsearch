import { test, expect } from "vite-plus/test";
import { icuTokenizer } from "../src/core/postings.ts";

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
