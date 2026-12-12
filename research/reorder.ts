/**
 * Document reordering: can we shrink the postings by permuting documents?
 *
 * The permutation costs ~N bytes, while term reordering costs a permutation of
 * the whole vocabulary. So if reordering helps, do it on documents.
 *
 *   node bench/reorder.ts [siteDir]
 */
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { loadSite } from "../src/host/corpus.ts";
import { buildPostings, icuTokenizer } from "../src/core/postings.ts";
import { varint } from "./encodings.ts";
import { writeVarint } from "../src/core/bitio.ts";

const SITE =
  process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), "git/copainter/docs-site/dist");
const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));

/** doc -> set of term ids */
const docTerms: Set<number>[] = P.docs.map(() => new Set());
for (const [i, t] of P.terms.entries()) for (const p of t.postings) docTerms[p.doc].add(i);

function jaccard(a: Set<number>, b: Set<number>) {
  let inter = 0;
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) inter++;
  return inter / (a.size + b.size - inter || 1);
}

function greedyOrder(): number[] {
  const n = P.docs.length;
  const sim: number[][] = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) sim[i][j] = sim[j][i] = jaccard(docTerms[i], docTerms[j]);
  // start from the document with the highest total similarity
  let start = 0;
  let bestTotal = -1;
  for (let i = 0; i < n; i++) {
    const total = sim[i].reduce((a, b) => a + b, 0);
    if (total > bestTotal) {
      bestTotal = total;
      start = i;
    }
  }
  const used = Array.from({ length: n }, () => false);
  const order = [start];
  used[start] = true;
  while (order.length < n) {
    let pick = -1;
    let pickScore = -1;
    const last = order[order.length - 1];
    for (let j = 0; j < n; j++) {
      if (used[j]) continue;
      const score = sim[last][j];
      if (score > pickScore) {
        pickScore = score;
        pick = j;
      }
    }
    order.push(pick);
    used[pick] = true;
  }
  return order;
}

function measure(order: number[], label: string) {
  const rank = Array.from<number>({ length: order.length });
  order.forEach((doc, i) => (rank[doc] = i));

  // build per-term sorted reordered doc ids
  const perTerm: number[][] = P.terms.map((t) =>
    t.postings.map((p) => rank[p.doc]).sort((a, b) => a - b),
  );
  const docBytes: number[] = [];
  for (const ids of perTerm)
    for (const b of varint.encode(ids, { count: ids.length, max: order.length - 1 }))
      docBytes.push(b);

  // positions: interleaved varint with reordered doc ids
  const posBytes: number[] = [];
  for (const t of P.terms) {
    const groups = t.postings
      .map((p) => ({ doc: rank[p.doc], positions: p.positions }))
      .sort((a, b) => a.doc - b.doc);
    let pd = 0;
    for (const g of groups) {
      writeVarint(posBytes, g.doc - pd);
      pd = g.doc;
      writeVarint(posBytes, g.positions.length);
      let pp = 0;
      for (const x of g.positions) {
        writeVarint(posBytes, x - pp);
        pp = x;
      }
    }
  }

  const perm = Buffer.from(order.map((d) => d & 0xff));
  const docBuf = Buffer.from(docBytes);
  const posBuf = Buffer.from(posBytes);
  console.log(
    `${label.padEnd(22)}doc ${pad(br(docBuf), 7)}  pos ${pad(br(posBuf), 7)}  sum ${pad(
      br(docBuf) + br(posBuf),
      7,
    )}  perm ${pad(br(perm), 5)}  total ${pad(br(docBuf) + br(posBuf) + br(perm), 7)}`,
  );
  return { doc: br(docBuf), pos: br(posBuf), perm: br(perm) };
}

console.log(`site ${SITE}`);
console.log(`corpus ${P.docs.length} pages, ${P.occurrences} tokens, ${P.vocabularySize} terms\n`);

const pathOrder = P.docs.map((_, i) => i);
const lengthOrder = P.docs
  .map((d, i) => ({ i, len: d.text.length }))
  .sort((a, b) => a.len - b.len)
  .map((x) => x.i);
const simOrder = greedyOrder();

measure(pathOrder, "path order");
measure(lengthOrder, "length order");
measure(simOrder, "similarity greedy");
