import { test, expect } from "vite-plus/test";
import { buildAndOpen } from "../src/core/build.ts";
import { createSearch } from "../src/core/search.ts";
import type { Doc } from "../src/core/doc.ts";
import type { SearchOptions } from "../src/core/search.ts";

const DOCS: Doc[] = [
  { url: "/en/a/", title: "Refunds", lang: "en", text: "Refunds take five days." },
  { url: "/en-US/b/", title: "Refunds US", lang: "en-US", text: "Refunds take ten days." },
  { url: "/ja/c/", title: "返金", lang: "ja", text: "返金は五日かかります。返金の申請はこちら。" },
  { url: "/zh/d/", title: "退款", lang: "zh", text: "退款需要五天。" },
];

function search(query: string, opts?: SearchOptions) {
  const { reader } = buildAndOpen(DOCS);
  return createSearch(reader).search(query, opts);
}

const urls = (hits: ReturnType<typeof search>): string[] => hits.map((hit) => hit.url).sort();

test("lang: no filter returns every language", () => {
  expect(urls(search("refunds", { limit: 10 }))).toEqual(["/en-US/b/", "/en/a/"]);
});

test("lang: a bare language matches its regional variants", () => {
  expect(urls(search("refunds", { lang: "en" }))).toEqual(["/en-US/b/", "/en/a/"]);
});

test("lang: a specific variant excludes the bare language", () => {
  expect(urls(search("refunds", { lang: "en-US" }))).toEqual(["/en-US/b/"]);
});

test("lang: an array is ORed", () => {
  expect(urls(search("返金", { lang: ["ja"] }))).toEqual(["/ja/c/"]);
  expect(urls(search("退款", { lang: ["ja", "zh"] }))).toEqual(["/zh/d/"]);
});

test("lang: a non-matching language returns nothing", () => {
  expect(search("refunds", { lang: "ja" })).toEqual([]);
});
