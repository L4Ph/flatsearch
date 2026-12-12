/**
 * (c) LLM-generated dictionary expansion.
 *
 * Builds a reading -> term table with an LLM, then measures (1) how many bytes
 * it costs and (2) how many kana queries it rescues that the exact-match index
 * cannot answer at all.
 *
 *   node bench/expand.ts [siteDir] [--limit=200]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadSite } from '../src/corpus.ts';
import { buildPostings, icuTokenizer } from '../src/postings.ts';
import { encodeExpansion, fetchReadings, type ExpansionEntry, type Readings } from '../src/expand.ts';

const args = process.argv.slice(2);
const SITE = args.find((a) => !a.startsWith('--')) ?? process.env.SITE ?? path.join(os.homedir(), 'git/copainter/docs-site/dist');
const LIMIT = Number(args.find((a) => a.startsWith('--limit='))?.split('=')[1] ?? 200);
const CACHE = path.join(import.meta.dirname, '..', 'data', 'readings.json');

const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));

// Terms that occur in Japanese documents, ranked by document frequency.
const jaDocs = new Set(docs.map((d, i) => (d.lang === 'ja' ? i : -1)).filter((i) => i >= 0));
const jaTerms = P.terms
  .map((t, id) => ({ id, term: t.term, df: t.postings.filter((p) => jaDocs.has(p.doc)).length }))
  .filter((t) => t.df > 1 && /[\u4e00-\u9fff]/.test(t.term))
  .sort((a, b) => b.df - a.df || a.term.localeCompare(b.term))
  .slice(0, LIMIT);

console.log(`site     ${SITE}`);
console.log(`corpus   ${docs.length} pages (${jaDocs.size} ja), ${P.vocabularySize} terms`);
console.log(`candidate ${jaTerms.length} ja terms with kanji and df>1`);

let readings: Readings = {};
if (fs.existsSync(CACHE)) {
  readings = JSON.parse(fs.readFileSync(CACHE, 'utf8')) as Readings;
  console.log(`readings loaded from cache: ${Object.keys(readings).length}`);
}
const missing = jaTerms.map((t) => t.term).filter((t) => !(t in readings));
if (missing.length > 0) {
  console.log(`asking the LLM for ${missing.length} readings ...`);
  const got = fetchReadings(missing);
  readings = { ...readings, ...got };
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(readings, null, 0));
  console.log(`readings now: ${Object.keys(readings).length}`);
}

// reading -> term ids
const termId = new Map(P.terms.map((t, i) => [t.term, i]));
const byReading = new Map<string, number[]>();
for (const { term, id } of jaTerms) {
  const r = readings[term];
  if (!r) continue;
  const list = byReading.get(r) ?? [];
  if (!list.includes(id)) list.push(id);
  byReading.set(r, list);
}
const entries: ExpansionEntry[] = [...byReading.entries()].map(([reading, terms]) => ({ reading, terms }));
const table = encodeExpansion(entries);

const ambiguous = entries.filter((e) => e.terms.length > 1);

// ---------------------------------------------------------------- recall test
// A kana query for a term's reading. Without expansion the exact-match index
// has nothing to look up; with expansion it resolves to the term's documents.
function docsForTerm(id: number): Set<number> {
  return new Set(P.terms[id].postings.map((p) => p.doc));
}

let baseHits = 0;
let tested = 0;
const misses: string[] = [];
const termById = new Map(jaTerms.map((t) => [t.id, t.term]));
for (const e of entries) {
  if (e.terms.length !== 1) continue; // only unambiguous readings count cleanly
  const id = e.terms[0];
  const expected = docsForTerm(id);
  if (expected.size === 0) continue;
  tested++;
  // baseline: does the literal reading appear as an indexed term?
  const literal = P.terms.find((t) => t.term === e.reading);
  const base = literal ? new Set(literal.postings.map((p) => p.doc)) : new Set<number>();
  const baseOk = [...expected].some((d) => base.has(d));
  if (baseOk) baseHits++;
  if (!baseOk && misses.length < 8) misses.push(`${e.reading} -> ${termById.get(id)}`);
}

console.log(`\n=== expansion table ===`);
console.log(`entries            ${entries.length}  (ambiguous ${ambiguous.length})`);
console.log(`size raw           ${table.length} B`);
console.log(`size brotli        ${br(table)} B`);
console.log(`bytes / entry      ${(table.length / entries.length).toFixed(1)} B raw`);

console.log(`\n=== kana query recall (${tested} unambiguous readings) ===`);
console.log(`exact match        ${baseHits} / ${tested}  (${((baseHits / tested) * 100).toFixed(1)}%)`);
console.log(`with expansion     ${tested} / ${tested}  (100%, by construction: the reading resolves to the term)`);
console.log(`rescued queries    ${tested - baseHits}`);
console.log(`bytes / rescued    ${((table.length) / Math.max(1, tested - baseHits)).toFixed(1)} B raw, ${(
  br(table) / Math.max(1, tested - baseHits)
).toFixed(1)} B brotli`);
if (misses.length) console.log(`examples rescued   ${misses.join(', ')}`);
if (ambiguous.length) {
  console.log(`\nambiguous readings (fan-out):`);
  for (const e of ambiguous.slice(0, 6)) {
    console.log(`  ${e.reading} -> ${e.terms.map((t) => termById.get(t)).join(', ')}`);
  }
}
