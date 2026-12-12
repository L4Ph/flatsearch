/**
 * How much does position granularity actually cost in accuracy?
 *
 * Positions exist to answer "are these tokens adjacent?" without reading the
 * document. Coarsening them can only produce false positives (never misses),
 * so the metric is phrase-query precision and how many extra candidates you
 * would have to fetch and verify to fill a result page.
 *
 *   node bench/granularity.ts [siteDir] [--queries=400]
 */
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { loadSite } from "../src/host/corpus.ts";
import { icuTokenizer } from "../src/core/postings.ts";
import { writeVarint } from "../src/core/bitio.ts";
import { encodePositionsEnum } from "./positions.ts";

const args = process.argv.slice(2);
const SITE =
  args.find((a) => !a.startsWith("--")) ??
  process.env.SITE ??
  path.join(os.homedir(), "git/copainter/docs-site/dist");
const NQ = Number(args.find((a) => a.startsWith("--queries="))?.split("=")[1] ?? 400);

const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

// ---------------------------------------------------------------- corpus
const docs = loadSite(SITE);
const tok = icuTokenizer({ dropParticles: true });
const tokens: string[][] = docs.map((d) => tok.tokenize(d.text));
const docBytes = docs.map(
  (d) =>
    zlib.brotliCompressSync(Buffer.from(d.text), {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
);

// term -> doc -> positions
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

const N = docs.length;
const df = new Map<string, number>();
for (const [t, m] of post) df.set(t, m.size);
const idf = (t: string) => Math.log(1 + N / (df.get(t) ?? N));
const tfIn = (t: string, doc: number) => post.get(t)?.get(doc)?.length ?? 0;

// ---------------------------------------------------------------- queries
// Phrase queries sampled from real token runs. Ground truth is computed by
// scanning the token arrays, i.e. the exact semantics a perfect index gives.
let seed = 20261213;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

interface Query {
  phrase: string[];
  truth: Set<number>;
}

const queries: Query[] = [];
const seen = new Set<string>();
let guard = 0;
while (queries.length < NQ && guard++ < NQ * 50) {
  const doc = Math.floor(rnd() * N);
  const ts = tokens[doc];
  if (ts.length < 12) continue;
  const k = rnd() < 0.5 ? 2 : 3;
  const start = Math.floor(rnd() * (ts.length - k));
  const phrase = ts.slice(start, start + k);
  if (phrase.some((t) => t.length < 2)) continue;
  const key = phrase.join("\u0001");
  if (seen.has(key)) continue;
  seen.add(key);
  const truth = new Set<number>();
  for (let d = 0; d < N; d++) {
    const a = tokens[d];
    outer: for (let i = 0; i + k <= a.length; i++) {
      for (let j = 0; j < k; j++) if (a[i + j] !== phrase[j]) continue outer;
      truth.add(d);
      break;
    }
  }
  if (truth.size === 0 || truth.size > 40) continue;
  queries.push({ phrase, truth });
}

// ---------------------------------------------------------------- matching
type Match = (phrase: string[], doc: number) => boolean;

/** Exact: every token occupies consecutive positions. */
const exactMatch: Match = (phrase, doc) => {
  const lists = phrase.map((t) => post.get(t)?.get(doc));
  if (lists.some((l) => !l)) return false;
  for (const p of lists[0]!) {
    let ok = true;
    for (let j = 1; j < phrase.length; j++) if (!lists[j]!.includes(p + j)) ok = false;
    if (ok) return true;
  }
  return false;
};

/** Block: some block of `size` tokens contains an occurrence of every token. */
const blockMatch =
  (size: number): Match =>
  (phrase, doc) => {
    const lists = phrase.map((t) => post.get(t)?.get(doc));
    if (lists.some((l) => !l)) return false;
    const blocks = lists.map((l) => new Set(l!.map((p) => Math.floor((p - 1) / size))));
    for (const b of blocks[0]) if (blocks.every((s) => s.has(b))) return true;
    return false;
  };

/** Block with each occurrence indexed into its own block and the previous one,
 *  so a phrase that straddles a boundary is still found. */
const overlapBlockMatch =
  (size: number): Match =>
  (phrase, doc) => {
    const lists = phrase.map((t) => post.get(t)?.get(doc));
    if (lists.some((l) => !l)) return false;
    const blocks = lists.map((l) => {
      const s = new Set<number>();
      for (const p of l!) {
        const b = Math.floor((p - 1) / size);
        s.add(b);
        if (b > 0) s.add(b - 1);
      }
      return s;
    });
    for (const b of blocks[0]) if (blocks.every((s) => s.has(b))) return true;
    return false;
  };

/** Doc: every token occurs somewhere in the document. */
const docMatch: Match = (phrase, doc) => phrase.every((t) => post.get(t)?.has(doc));

function evaluate(match: Match, label: string) {
  let pAt10 = 0;
  let rAt10 = 0;
  let verified = 0;
  let hits = 0;
  let scored = 0;
  const needs: number[] = [];
  let bytes = 0;
  for (const q of queries) {
    const cands: Array<{ doc: number; score: number }> = [];
    for (let d = 0; d < N; d++) {
      if (!match(q.phrase, d)) continue;
      let score = 0;
      for (const t of q.phrase) score += tfIn(t, d) * idf(t);
      cands.push({ doc: d, score });
    }
    scored++;
    cands.sort((a, b) => b.score - a.score);
    const top = cands.slice(0, 10);
    const good = top.filter((c) => q.truth.has(c.doc)).length;
    pAt10 += good / Math.max(1, top.length);
    rAt10 += good / q.truth.size;
    // how many candidates must be verified to yield 10 true hits
    let need = 0;
    let found = 0;
    let fetched = 0;
    for (const c of cands) {
      need++;
      fetched += docBytes[c.doc];
      if (q.truth.has(c.doc)) found++;
      if (found === 10) break;
    }
    bytes += fetched;
    verified += need;
    hits += found;
    needs.push(need);
  }
  needs.sort((a, b) => a - b);
  const q = (f: number) => needs[Math.min(needs.length - 1, Math.floor(needs.length * f))];
  return {
    label,
    pAt10: pAt10 / scored,
    rAt10: rAt10 / scored,
    avgToFill10: verified / scored,
    p50: q(0.5),
    p90: q(0.9),
    avgBytes: bytes / scored,
    scored,
    hits,
  };
}

// ---------------------------------------------------------------- index size
function positionsSize(mode: "exact" | number | "doc") {
  const groups: Array<{ positions: number[]; length: number }> = [];
  const counts: number[] = [];
  for (const t of [...post.keys()].sort()) {
    const m = post.get(t)!;
    for (const doc of [...m.keys()].sort((a, b) => a - b)) {
      const ps = m.get(doc)!;
      const L = tokens[doc].length;
      if (mode === "doc") {
        writeVarint(counts, 1);
        groups.push({ positions: [1], length: 1 });
      } else if (mode === "exact") {
        groups.push({ positions: ps, length: L });
      } else {
        const bs = [...new Set(ps.map((p) => Math.floor((p - 1) / mode)))].map((b) => b + 1);
        groups.push({ positions: bs, length: Math.ceil(L / mode) });
      }
    }
  }
  const enc = encodePositionsEnum(groups);
  return br(enc.counts) + br(enc.bits);
}

// ---------------------------------------------------------------- report
console.log(`site ${SITE}`);
console.log(`corpus ${N} pages, ${queries.length} phrase queries (2-3 tokens)\n`);

const rows = [
  evaluate(exactMatch, "exact"),
  ...[16, 32, 64, 128].map((s) => evaluate(blockMatch(s), `block ${s}`)),
  ...[16, 32, 64, 128].map((s) => evaluate(overlapBlockMatch(s), `block* ${s}`)),
  evaluate(docMatch, "documents only"),
];

console.log(
  `${pad("granularity", 15)}${pad("P@10", 8)}${pad("R@10", 8)}${pad("fetch p50", 11)}${pad("p90", 6)}${pad("text KB", 10)}${pad("index B", 10)}`,
);
for (const r of rows) {
  const mode =
    r.label === "exact"
      ? "exact"
      : r.label === "documents only"
        ? "doc"
        : Number(r.label.split(" ")[1]);
  const size = positionsSize(mode as "exact" | number | "doc");
  console.log(
    `${r.label.padEnd(15)}${pad(r.pAt10.toFixed(3), 8)}${pad(r.rAt10.toFixed(3), 8)}${pad(r.p50, 11)}${pad(r.p90, 6)}${pad((r.avgBytes / 1024).toFixed(1), 10)}${pad(size, 10)}`,
  );
}
console.log(
  `\n"to fill 10" = candidates you must fetch and verify on average to confirm 10 true hits.`,
);
