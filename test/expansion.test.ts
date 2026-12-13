import { test, expect } from "vite-plus/test";
import { buildAndOpen } from "../src/core/build.ts";
import { createSearch } from "../src/core/search.ts";
import type { Doc } from "../src/core/doc.ts";

const DOCS: Doc[] = [
  {
    url: "/exact/",
    title: "Refund policy",
    lang: "en",
    text: "A refund is issued within five days. The refund form is short.",
  },
  {
    url: "/plural/",
    title: "Refunds and refunding",
    lang: "en",
    text: "Refunds are processed weekly. Refunding takes longer.",
  },
  {
    url: "/class/",
    title: "Classes",
    lang: "en",
    text: "This class covers classic patterns.",
  },
  {
    url: "/universal/",
    title: "Universal design",
    lang: "en",
    text: "Universal design is a principle about accessibility.",
  },
  {
    url: "/ja/",
    title: "請求と解約",
    lang: "ja",
    text: "請求と解約について説明します。",
  },
];

function search(query: string, limit = 5) {
  const { reader } = buildAndOpen(DOCS);
  return createSearch(reader).search(query, { limit });
}

test("expansion: an exact match outranks a related form", () => {
  const hits = search("refund");
  expect(hits[0]?.url).toBe("/exact/");
  expect(hits.map((h) => h.url)).toContain("/plural/");
});

test("expansion: a plural query reaches the singular", () => {
  const hits = search("refunds");
  expect(hits.map((h) => h.url)).toContain("/exact/");
});

test("expansion: a gerund query reaches the base form", () => {
  const hits = search("refunding");
  expect(hits.map((h) => h.url)).toContain("/exact/");
});

test("expansion: a token that exists is not widened to unrelated words", () => {
  const hits = search("class");
  expect(hits.map((h) => h.url)).toContain("/class/");
  expect(hits.map((h) => h.url)).not.toContain("/universal/");
});

test("expansion: a plural query finds a singular token", () => {
  const hits = search("classes");
  expect(hits.map((h) => h.url)).toContain("/class/");
});

test("expansion: a token absent from the index widens by prefix only", () => {
  const hits = search("refunding");
  expect(hits.length).toBeGreaterThan(0);
  const universal = search("university");
  expect(universal.map((h) => h.url)).not.toContain("/universal/");
});

test("expansion: CJK queries are untouched", () => {
  const hits = search("請求");
  expect(hits.map((h) => h.url)).toEqual(["/ja/"]);
});
