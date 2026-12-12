/**
 * What actually belongs in the first load?
 *
 * The total artifact is not the bundle. A search box needs the dictionary and
 * document-level postings to rank anything; positions and body text are only
 * needed to answer phrase queries and to render excerpts.
 *
 *   node bench/bundles.ts [siteDir]
 */
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadSite } from '../src/corpus.ts';
import { buildPostings, icuTokenizer } from '../src/postings.ts';
import { varint } from '../src/encodings.ts';
import { writeVarint } from '../src/bitio.ts';

const SITE = process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), 'git/copainter/docs-site/dist');
const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));
const N = docs.length;

// ---------------------------------------------------------------- sections
const dict: number[] = [];
{
  let prev = '';
  for (const t of P.terms) {
    let p = 0;
    while (p < t.term.length && p < prev.length && t.term[p] === prev[p]) p++;
    writeVarint(dict, p);
    const suffix = Buffer.from(t.term.slice(p));
    writeVarint(dict, suffix.length);
    for (const b of suffix) dict.push(b);
    prev = t.term;
  }
}

const docIds: number[] = [];
for (const t of P.terms) {
  const ids = t.postings.map((p) => p.doc);
  for (const b of varint.encode(ids, { count: ids.length, max: N - 1 })) docIds.push(b);
}

// term frequency per (term, doc), as a separate stream
const tfs: number[] = [];
for (const t of P.terms) for (const p of t.postings) writeVarint(tfs, p.positions.length);

// exact positions, columnar: counts then gaps
const counts: number[] = [];
const gaps: number[] = [];
for (const t of P.terms) {
  for (const p of t.postings) {
    writeVarint(counts, p.positions.length);
    let prev = 0;
    for (const x of p.positions) {
      writeVarint(gaps, x - prev);
      prev = x;
    }
  }
}

// body text, one stream
const text: number[] = [];
for (const d of docs) {
  const b = Buffer.from(d.text);
  writeVarint(text, b.length);
  for (const x of b) text.push(x);
}

const meta = Buffer.from(JSON.stringify(docs.map((d) => [d.url, d.title, d.lang])));

const S = {
  dict: Buffer.from(dict),
  docIds: Buffer.from(docIds),
  tfs: Buffer.from(tfs),
  counts: Buffer.from(counts),
  gaps: Buffer.from(gaps),
  text: Buffer.from(text),
  meta,
};
type Key = keyof typeof S;

function total(keys: Key[], combined: boolean) {
  if (combined) return br(Buffer.concat(keys.map((k) => S[k])));
  return keys.reduce((a, k) => a + br(S[k]), 0);
}

console.log(`site ${SITE}`);
console.log(`corpus ${docs.length} pages, ${P.occurrences} tokens, ${P.vocabularySize} terms\n`);

console.log('section sizes (brotli, alone)');
for (const k of Object.keys(S) as Key[]) console.log(`  ${k.padEnd(8)} ${pad(br(S[k]), 7)} B`);

const variants: Array<{ name: string; keys: Key[]; note: string }> = [
  { name: 'doc-level only', keys: ['dict', 'docIds', 'meta'], note: 'presence ranking' },
  { name: 'doc-level + tf', keys: ['dict', 'docIds', 'tfs', 'meta'], note: 'BM25' },
  // tf is exactly positions.length, so it must never be stored alongside counts.
  { name: 'positions (no text)', keys: ['dict', 'docIds', 'counts', 'gaps', 'meta'], note: 'phrase without text' },
  { name: 'everything', keys: ['dict', 'docIds', 'counts', 'gaps', 'text', 'meta'], note: 'single blob, tf folded into counts' },
  { name: 'everything + dup tf', keys: ['dict', 'docIds', 'tfs', 'counts', 'gaps', 'text', 'meta'], note: 'the redundant version' },
];

console.log(`\n${'first load'.padEnd(22)}${pad('combined', 10)}${pad('separate', 10)}  note`);
for (const v of variants) {
  console.log(
    `${v.name.padEnd(22)}${pad(total(v.keys, true), 10)}${pad(total(v.keys, false), 10)}  ${v.note}`,
  );
}

// ------------------------------------------------------------------ Pagefind
console.log('\nreference: Pagefind 1.6.0 on the same site (data-pagefind-body on <main>)');
console.log('  wasm                55386');
console.log('  pagefind.js (br)    12080');
console.log('  index chunks       227756  (12 files; a query fetches the matching ones)');
console.log('  fragments          178383  (149 files; fetched for the visible results)');
