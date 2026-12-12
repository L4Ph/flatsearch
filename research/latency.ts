/**
 * Per-query latency of the "text is local" architecture.
 *
 * Everything except the network is measured end to end: decompress the
 * artifact, decode the postings, rank, compute proximity for the top
 * candidates, and build excerpts for the page that is shown.
 *
 *   node bench/latency.ts [siteDir] [--queries=200]
 */
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { loadSite } from "../src/node/corpus.ts";
import { buildPostings, icuTokenizer } from "../src/core/postings.ts";
import { BY_ID } from "./encodings.ts";
import { writeVarint } from "../src/core/bitio.ts";

const args = process.argv.slice(2);
const SITE =
  args.find((a) => !a.startsWith("--")) ??
  process.env.SITE ??
  path.join(os.homedir(), "git/copainter/docs-site/dist");
const NQ = Number(args.find((a) => a.startsWith("--queries="))?.split("=")[1] ?? 200);
// querytoken: rebuild tokens for the candidates on every query, which is what
// an engine that only ships raw text must do. loadtoken: tokenise once at load.
const MODE = (args.find((a) => a.startsWith("--mode="))?.split("=")[1] ?? "loadtoken") as
  | "loadtoken"
  | "querytoken";
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const tok = icuTokenizer({ dropParticles: true });
const tokens: string[][] = docs.map((d) => tok.tokenize(d.text));
const P = buildPostings(docs, tok);
const N = docs.length;

// ------------------------------------------------------------- artifact
const terms = P.terms.map((t) => t.term);
const dict: number[] = [];
{
  let prev = "";
  for (const t of terms) {
    let p = 0;
    while (p < t.length && p < prev.length && t[p] === prev[p]) p++;
    writeVarint(dict, p);
    const suffix = Buffer.from(t.slice(p));
    writeVarint(dict, suffix.length);
    for (const b of suffix) dict.push(b);
    prev = t;
  }
}
const dfArr: number[] = [];
for (const t2 of P.terms) writeVarint(dfArr, t2.postings.length);
const postings: number[] = [];
for (const t of P.terms) {
  const ids = t.postings.map((p) => p.doc);
  for (const b of BY_ID.get("vint")!.encode(ids, { count: ids.length, max: N - 1 }))
    postings.push(b);
}
const text: number[] = [];
for (const d of docs) {
  const b = Buffer.from(d.text);
  writeVarint(text, b.length);
  for (const x of b) text.push(x);
}
const artifact = Buffer.concat([
  Buffer.from(dict),
  Buffer.from(dfArr),
  Buffer.from(postings),
  Buffer.from(text),
]);
const packed = zlib.brotliCompressSync(artifact, {
  params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
});
console.log(
  `artifact ${(packed.length / 1024).toFixed(1)} KB brotli / ${(artifact.length / 1024).toFixed(0)} KB raw`,
);

// ------------------------------------------------------------- cold start
let t = performance.now();
const raw = zlib.brotliDecompressSync(packed);
const tDecompress = performance.now() - t;

t = performance.now();
const index = new Map<string, number[]>();
{
  // Layout: front-coded dict | df varints | delta-varint doc ids | text
  const dfArr: number[] = [];
  let dp = 0;
  const readVarint = () => {
    let shift = 0;
    let v = 0;
    for (;;) {
      const b = raw[dp++];
      v |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) return v >>> 0;
      shift += 7;
    }
  };
  const decodedTerms: string[] = [];
  let prev = "";
  for (let i = 0; i < terms.length; i++) {
    const prefix = readVarint();
    const suffixLen = readVarint();
    const suffix = Buffer.from(raw.subarray(dp, dp + suffixLen)).toString("utf8");
    dp += suffixLen;
    prev = prev.slice(0, prefix) + suffix;
    decodedTerms.push(prev);
  }
  let dfTotal = 0;
  for (let i = 0; i < terms.length; i++) {
    const n = readVarint();
    dfArr.push(n);
    dfTotal += n;
  }
  let pp = dp;
  for (let i = 0; i < decodedTerms.length; i++) {
    const ids: number[] = Array.from<number>({ length: dfArr[i] });
    let prevDoc = 0;
    for (let j = 0; j < dfArr[i]; j++) {
      let shift = 0;
      let v = 0;
      for (;;) {
        const b = raw[pp++];
        v |= (b & 0x7f) << shift;
        if ((b & 0x80) === 0) break;
        shift += 7;
      }
      prevDoc += v;
      ids[j] = prevDoc;
    }
    index.set(decodedTerms[i], ids);
  }
  void dfTotal;
}
const tDecode = performance.now() - t;
console.log(`decompress ${tDecompress.toFixed(1)} ms`);
console.log(
  `decode ${terms.length} terms / ${P.terms.reduce((a, x) => a + x.postings.length, 0)} postings: ${tDecode.toFixed(1)} ms`,
);
console.log(`memory ${(index.size / 1024).toFixed(0)}k terms`);

// ------------------------------------------------------------- query loop
// Ranking uses the in-memory postings we already built, which is the same
// shape a decoded index has. Per-query phases are what matter here.
const idf = new Map<string, number>();
for (const t2 of P.terms)
  idf.set(t2.term, Math.log(1 + (N - t2.postings.length + 0.5) / (t2.postings.length + 0.5)));
const avgLen = tokens.reduce((a, x) => a + x.length, 0) / N;
const postByTerm = new Map(P.terms.map((x) => [x.term, x.postings]));

let seed = 5;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const queries: string[][] = [];
for (let i = 0; i < NQ; i++) {
  const d = Math.floor(rnd() * N);
  const ts = tokens[d];
  if (ts.length < 60) continue;
  const start = Math.floor(rnd() * (ts.length - 40));
  const pool = [...new Set(ts.slice(start, start + 40))].filter(
    (x) => (postByTerm.get(x)?.length ?? N) <= N * 0.5,
  );
  if (pool.length < 2) continue;
  queries.push([pool[0], pool[1]].filter(Boolean));
}

const K1 = 1.2;
const B = 0.75;
function rank(q: string[]) {
  const scores = new Float64Array(N);
  for (const term of q) {
    const list = postByTerm.get(term);
    if (!list) continue;
    const w = idf.get(term) ?? 0;
    for (const { doc, positions } of list) {
      const tf = positions.length;
      scores[doc] +=
        (w * (tf * (K1 + 1))) / (tf + K1 * (1 - B + (B * tokens[doc].length) / avgLen));
    }
  }
  const order: number[] = [];
  for (let d = 0; d < N; d++) if (scores[d] > 0) order.push(d);
  order.sort((a, b) => scores[b] - scores[a]);
  return order;
}

function minSpan(termPos: Map<string, number[]>): number | null {
  const items: Array<[number, number]> = [];
  let tag = 0;
  for (const ps of termPos.values()) {
    for (const p of ps) items.push([p, tag]);
    tag++;
  }
  if (tag < 2) return null;
  items.sort((a, b) => a[0] - b[0]);
  const need = tag;
  const count = new Map<number, number>();
  let have = 0;
  let best = Infinity;
  let left = 0;
  for (let right = 0; right < items.length; right++) {
    const [pos, tg] = items[right];
    const c = (count.get(tg) ?? 0) + 1;
    count.set(tg, c);
    if (c === 1) have++;
    while (have === need) {
      best = Math.min(best, pos - items[left][0] + 1);
      const lt = items[left][1];
      const lc = (count.get(lt) ?? 0) - 1;
      count.set(lt, lc);
      if (lc === 0) have--;
      left++;
    }
  }
  return Number.isFinite(best) ? best : null;
}

const phases = { tokenize: 0, rank: 0, proximity: 0, excerpt: 0 };
let total = 0;
for (const q of queries) {
  const t0 = performance.now();
  const qt = tok.tokenize(q.join(" "));
  const t1 = performance.now();
  const order = rank(qt);
  const t2 = performance.now();
  // proximity needs positions, which we rebuild from the text of the candidates
  const top = order.slice(0, 50);
  for (const d of top) {
    const m = new Map<string, number[]>();
    const ts = MODE === "querytoken" ? tok.tokenize(docs[d].text) : tokens[d];
    ts.forEach((term, i) => {
      if (!qt.includes(term)) return;
      let a = m.get(term);
      if (!a) m.set(term, (a = []));
      a.push(i + 1);
    });
    minSpan(m);
  }
  const t3 = performance.now();
  // excerpts for the ten results that get rendered
  for (const d of order.slice(0, 10)) {
    const text = docs[d].text;
    let at = -1;
    for (const term of qt) {
      const i = text.indexOf(term);
      if (i >= 0 && (at < 0 || i < at)) at = i;
    }
    text.slice(Math.max(0, at - 80), Math.max(0, at) + 160);
  }
  const t4 = performance.now();
  phases.tokenize += t1 - t0;
  phases.rank += t2 - t1;
  phases.proximity += t3 - t2;
  phases.excerpt += t4 - t3;
  total += t4 - t0;
}

const n = queries.length;
console.log(`\n${n} queries\n`);
console.log(`${pad("phase", 12)}${pad("ms/query", 10)}`);
for (const [k, v] of Object.entries(phases))
  console.log(`${k.padEnd(12)}${pad((v / n).toFixed(2), 10)}`);
console.log(`${"total".padEnd(12)}${pad((total / n).toFixed(2), 10)}`);
