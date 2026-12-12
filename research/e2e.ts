/**
 * End-to-end: build the artifact for a real site, reopen it, and query it.
 *
 *   node bench/e2e.ts [siteDir]
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadSite } from "../src/node/corpus.ts";
import { buildIndex } from "../src/core/build.ts";
import { openIndex } from "../src/core/format.ts";
import { createSearch } from "../src/core/search.ts";

const SITE =
  process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), "git/copainter/docs-site/dist");
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const textBytes = docs.reduce((a, d) => a + Buffer.byteLength(d.text), 0);

let t = performance.now();
const built = buildIndex(docs);
const buildMs = performance.now() - t;
fs.mkdirSync(path.join(import.meta.dirname, "..", "data"), { recursive: true });
const out = path.join(import.meta.dirname, "..", "data", "index.tpf");
fs.writeFileSync(out, built.bytes);

console.log(`site      ${SITE}`);
console.log(`corpus    ${docs.length} pages, ${(textBytes / 1024).toFixed(0)} KB text`);
console.log(`build     ${buildMs.toFixed(0)} ms`);
console.log(`artifact  ${(built.bytes.length / 1024).toFixed(1)} KB -> ${out}`);
console.log(`terms     ${built.termCount}`);

console.log(`\nsections`);
let sum = 0;
for (const [k, v] of Object.entries(built.stats)) {
  if (k === "total" || k === "header") continue;
  sum += v;
  console.log(
    `  ${k.padEnd(11)} ${pad((v / 1024).toFixed(1), 8)} KB  ${((v / built.stats.total) * 100).toFixed(0)}%`,
  );
}
console.log(`  ${"total".padEnd(11)} ${pad((built.stats.total / 1024).toFixed(1), 8)} KB`);

t = performance.now();
const reader = openIndex(built.bytes);
const openMs = performance.now() - t;
const search = createSearch(reader);

const examples = ["転置", "圧縮 辞書", '"検索 エンジン"', "アカウント", "MCP"];
for (const q of examples) {
  const t0 = performance.now();
  const hits = search.search(q, { limit: 3 });
  const ms = performance.now() - t0;
  console.log(`\nquery "${q}"  ${hits.length} hits  ${ms.toFixed(1)} ms`);
  for (const h of hits) {
    console.log(`  ${h.url}  ${h.title}`);
    console.log(`    ${h.excerpt.replace(/\s+/g, " ").slice(0, 110)}`);
  }
}

// latency over a fixed workload
let seed = 11;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const terms = [...new Set(docs.flatMap((d) => d.text.split(/\s+/)))].filter((x) => x.length > 1);
const queries: string[] = [];
for (let i = 0; i < 100; i++) {
  const a = terms[Math.floor(rnd() * terms.length)];
  const b = terms[Math.floor(rnd() * terms.length)];
  queries.push(rnd() < 0.5 ? a : `${a} ${b}`);
}
t = performance.now();
for (const q of queries) search.search(q, { limit: 10 });
const per = (performance.now() - t) / queries.length;
console.log(
  `\nopen ${openMs.toFixed(1)} ms, ${per.toFixed(2)} ms/query over ${queries.length} queries`,
);
