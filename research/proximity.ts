/**
 * Does proximity ranking buy anything?
 *
 * Phrase *filtering* can be replaced by verifying in the text. Proximity
 * *ranking* cannot: it needs every candidate's positions to score, and that is
 * exactly what an index without positions does not have.
 *
 * Queries are k terms sampled from a window of one document (related, but not
 * adjacent), and that document is the single relevant result. This is the case
 * where proximity should matter most.
 *
 *   node bench/proximity.ts [siteDir] [--queries=400]
 */
import os from "node:os";
import path from "node:path";
import { loadSite } from "../src/node/corpus.ts";
import { icuTokenizer } from "../src/core/postings.ts";

const args = process.argv.slice(2);
const SITE =
  args.find((a) => !a.startsWith("--")) ??
  process.env.SITE ??
  path.join(os.homedir(), "git/copainter/docs-site/dist");
const NQ = Number(args.find((a) => a.startsWith("--queries="))?.split("=")[1] ?? 400);
// window: terms sampled from one 40-token run (what a user means by "these
// words together"). scatter: terms sampled independently across the document,
// the control case where proximity should carry no signal.
const MODE = (args.find((a) => a.startsWith("--mode="))?.split("=")[1] ?? "window") as
  | "window"
  | "scatter";
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const tok = icuTokenizer({ dropParticles: true });
const tokens: string[][] = docs.map((d) => tok.tokenize(d.text));
const N = docs.length;

const post = new Map<string, Map<number, number[]>>();
tokens.forEach((ts, doc) => {
  ts.forEach((t, i) => {
    let m = post.get(t);
    if (!m) post.set(t, (m = new Map()));
    let ps = m.get(doc);
    if (!ps) m.set(doc, (ps = []));
    ps.push(i + 1);
  });
});
const df = new Map<string, number>();
for (const [t, m] of post) df.set(t, m.size);
const avgLen = tokens.reduce((a, t) => a + t.length, 0) / N;

const BM25_K1 = 1.2;
const BM25_B = 0.75;
function bm25(terms: string[], doc: number): number {
  let s = 0;
  const dl = tokens[doc].length;
  for (const t of terms) {
    const tf = post.get(t)?.get(doc)?.length ?? 0;
    if (!tf) continue;
    const n = df.get(t) ?? N;
    const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
    s += idf * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + (BM25_B * dl) / avgLen)));
  }
  return s;
}

/** Smallest window (in tokens) covering one occurrence of every term. */
function minSpan(terms: string[], doc: number): number | null {
  const lists = terms.map((t) => post.get(t)?.get(doc));
  if (lists.some((l) => !l)) return null;
  type Item = { pos: number; tag: number };
  const items: Item[] = [];
  lists.forEach((l, tag) => {
    for (const p of l!) items.push({ pos: p, tag });
  });
  items.sort((a, b) => a.pos - b.pos);
  const need = terms.length;
  const count = new Map<number, number>();
  let have = 0;
  let best = Infinity;
  let left = 0;
  for (let right = 0; right < items.length; right++) {
    const t = items[right].tag;
    const c = (count.get(t) ?? 0) + 1;
    count.set(t, c);
    if (c === 1) have++;
    while (have === need) {
      best = Math.min(best, items[right].pos - items[left].pos + 1);
      const lt = items[left].tag;
      const lc = (count.get(lt) ?? 0) - 1;
      count.set(lt, lc);
      if (lc === 0) have--;
      left++;
    }
  }
  return Number.isFinite(best) ? best : null;
}

// ---------------------------------------------------------------- queries
let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

interface Query {
  terms: string[];
  source: number;
}
const queries: Query[] = [];
const seen = new Set<string>();
let guard = 0;
while (queries.length < NQ && guard++ < NQ * 100) {
  const source = Math.floor(rnd() * N);
  const ts = tokens[source];
  if (ts.length < 60) continue;
  const k = rnd() < 0.5 ? 2 : 3;
  const width = 40;
  const start = Math.floor(rnd() * (ts.length - width));
  const pool =
    MODE === "window"
      ? ts.slice(start, start + width)
      : Array.from({ length: width }, () => ts[Math.floor(rnd() * ts.length)]);
  const window = [...new Set(pool)].filter((t) => {
    const d = df.get(t) ?? N;
    return t.length >= 2 && d >= 3 && d <= N * 0.5;
  });
  if (window.length < k) continue;
  // sample k distinct terms from the window
  const picked: string[] = [];
  while (picked.length < k) {
    const t = window[Math.floor(rnd() * window.length)];
    if (!picked.includes(t)) picked.push(t);
  }
  const key = picked.slice().sort().join("\u0001");
  if (seen.has(key)) continue;
  seen.add(key);
  // the source must contain all of them
  if (!picked.every((t) => post.get(t)?.has(source))) continue;
  queries.push({ terms: picked, source });
}

// ---------------------------------------------------------------- rankers
type Ranker = { name: string; score: (q: Query, doc: number) => number | null };

const rankers: Ranker[] = [
  { name: "BM25", score: (q, d) => bm25(q.terms, d) || null },
  {
    name: "proximity only",
    score: (q, d) => {
      const span = minSpan(q.terms, d);
      return span === null ? null : 1 / span;
    },
  },
  ...[0.5, 1, 2, 4].map((lambda) => ({
    name: `BM25 + ${lambda}x proximity`,
    score: (q: Query, d: number) => {
      const base = bm25(q.terms, d);
      if (!base) return null;
      const span = minSpan(q.terms, d);
      if (span === null) return null;
      return base * (1 + lambda * (1 / span));
    },
  })),
];

function evaluate(r: Ranker) {
  let mrr = 0;
  let top1 = 0;
  let top3 = 0;
  let ndcg = 0;
  for (const q of queries) {
    const scored: Array<{ doc: number; s: number }> = [];
    for (let d = 0; d < N; d++) {
      const s = r.score(q, d);
      if (s !== null) scored.push({ doc: d, s });
    }
    scored.sort((a, b) => b.s - a.s);
    const rank = scored.findIndex((x) => x.doc === q.source);
    if (rank >= 0 && rank < 10) {
      mrr += 1 / (rank + 1);
      ndcg += 1 / Math.log2(rank + 2);
    }
    if (rank === 0) top1++;
    if (rank >= 0 && rank < 3) top3++;
  }
  return {
    mrr: mrr / queries.length,
    top1: top1 / queries.length,
    top3: top3 / queries.length,
    ndcg: ndcg / queries.length,
  };
}

console.log(`site ${SITE}`);
console.log(
  `corpus ${N} pages, ${queries.length} queries (2-3 related terms, source doc is the only relevant result)\n`,
);
console.log(
  `${pad("ranker", 24)}${pad("MRR@10", 9)}${pad("top-1", 8)}${pad("top-3", 8)}${pad("NDCG@10", 9)}`,
);
for (const r of rankers) {
  const m = evaluate(r);
  console.log(
    `${r.name.padEnd(24)}${pad(m.mrr.toFixed(3), 9)}${pad(m.top1.toFixed(3), 8)}${pad(m.top3.toFixed(3), 8)}${pad(m.ndcg.toFixed(3), 9)}`,
  );
}
