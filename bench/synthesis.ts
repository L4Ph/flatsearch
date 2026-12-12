/**
 * Synthesize a per-term encoding instead of picking one encoding for the whole
 * index. Measures the final brotli size of the concatenated stream, which is
 * what actually ships.
 *
 *   node bench/synthesis.ts [siteDir]
 */
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadSite } from '../src/corpus.ts';
import { buildPostings, icuTokenizer, type Postings, type TermPostings } from '../src/postings.ts';
import { ENCODERS, for128, interpolative, varint, type Ctx, type Encoder } from '../src/encodings.ts';
import { writeVarint } from '../src/bitio.ts';

const SITE = process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), 'git/copainter/docs-site/dist');
const Q_FINAL = 11;
const Q_SEARCH = 5;

const br = (b: Uint8Array | Buffer, q = Q_FINAL) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: q } }).length;

const pad = (s: string | number, n: number) => String(s).padStart(n);
const padEnd = (s: string, n: number) => s.padEnd(n);

interface Choice {
  term: string;
  enc: string;
  bytes: Uint8Array;
  /** Other encodings, kept for the search. */
  alts: Map<string, Uint8Array>;
  df?: number;
  first?: number;
  sig?: number[];
}

type Order = 'alpha' | 'grouped' | 'df' | 'dfdesc' | 'firstdoc' | 'sig';
const byTerm = (a: Choice, b: Choice) => (a.term < b.term ? -1 : a.term > b.term ? 1 : 0);
const CMP: Record<Order, (a: Choice, b: Choice) => number> = {
  alpha: byTerm,
  grouped: (a, b) => (a.enc !== b.enc ? (a.enc < b.enc ? -1 : 1) : byTerm(a, b)),
  df: (a, b) => (a.df ?? 0) - (b.df ?? 0) || byTerm(a, b),
  dfdesc: (a, b) => (b.df ?? 0) - (a.df ?? 0) || byTerm(a, b),
  firstdoc: (a, b) => (a.first ?? 0) - (b.first ?? 0) || (a.df ?? 0) - (b.df ?? 0),
  sig: (a, b) => {
    const x = a.sig ?? [];
    const y = b.sig ?? [];
    for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
    return (a.df ?? 0) - (b.df ?? 0);
  },
};

function assemble(choices: Choice[], order: Order): { raw: number; br: number; gz: number } {
  const sorted = [...choices].sort(CMP[order]);
  const parts = sorted.map((c) => Buffer.from(c.bytes));
  const raw = parts.reduce((a, p) => a + p.length, 0);
  const buf = Buffer.concat(parts);
  return { raw, br: br(buf), gz: zlib.gzipSync(buf, { level: 9 }).length };
}

function distribution(choices: Choice[]): string {
  const m = new Map<string, number>();
  for (const c of choices) m.set(c.enc, (m.get(c.enc) ?? 0) + 1);
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}:${v}`)
    .join(' ');
}

function isSorted(v: number[]) {
  for (let i = 1; i < v.length; i++) if (v[i] < v[i - 1]) return false;
  return true;
}

function pick(choices: Choice[], score: (c: Choice, bytes: Uint8Array) => number): Choice[] {
  return choices.map((c) => {
    let bestId = c.enc;
    let bestBytes = c.bytes;
    let best = score(c, c.bytes);
    for (const [id, bytes] of c.alts) {
      const s = score(c, bytes);
      if (s < best) {
        best = s;
        bestId = id;
        bestBytes = bytes;
      }
    }
    return { ...c, enc: bestId, bytes: bestBytes };
  });
}

/** Local search on the final compressed size, limited to the most promising terms. */
function greedy(initial: Choice[], order: Order, budget: number, passes = 2): Choice[] {
  let current = [...initial];
  let best = assemble(current, order).br;
  const order2 = [...current].sort((a, b) => {
    const pot = (c: Choice) => Math.max(...[...c.alts.values()].map((b) => b.length)) - c.bytes.length;
    return pot(b) - pot(a);
  });
  const considered = order2.slice(0, budget);
  for (let pass = 0; pass < passes; pass++) {
    let improved = false;
    for (const target of considered) {
      const idx = current.findIndex((c) => c.term === target.term);
      for (const [id, bytes] of current[idx].alts) {
        if (id === current[idx].enc) continue;
        const prev = current[idx];
        current[idx] = { ...prev, enc: id, bytes };
        const size = assemble(current, order).br;
        if (size < best) {
          best = size;
          improved = true;
        } else {
          current[idx] = prev;
        }
      }
    }
    if (!improved) break;
  }
  return current;
}

function table(title: string, rows: Array<{ name: string; r: { raw: number; br: number; gz: number }; note?: string }>) {
  console.log(`\n=== ${title} ===`);
  console.log(`${padEnd('strategy', 26)}${pad('raw', 10)}${pad('brotli', 9)}${pad('gzip', 9)}   note`);
  const best = Math.min(...rows.map((r) => r.r.br));
  for (const row of rows) {
    const mark = row.r.br === best ? ' *' : '';
    console.log(
      `${padEnd(row.name, 26)}${pad(row.r.raw, 10)}${pad(row.r.br, 9)}${pad(row.r.gz, 9)}   ${row.note ?? ''}${mark}`,
    );
  }
}

// ---------------------------------------------------------------- doc-ID stream
function docIdBench(P: Postings) {
  const max = P.docs.length - 1;
  const inputs = P.terms.map((t) => ({ term: t.term, values: t.postings.map((p) => p.doc) }));
  const fixed = inputs.map(({ term, values }) => {
    const ctx = { count: values.length, max };
    const alts = new Map<string, Uint8Array>();
    for (const e of ENCODERS) alts.set(e.id, e.encode(values, ctx));
    const [id, bytes] = [...alts.entries()].sort((a, b) => a[1].length - b[1].length)[0];
    return {
      term,
      enc: id,
      bytes,
      alts,
      df: values.length,
      first: values[0] ?? 0,
      sig: values.slice(0, 3),
    };
  });

  const rows = [];
  for (const e of ENCODERS) {
    const all = fixed.map((c) => ({ ...c, enc: e.id, bytes: c.alts.get(e.id)! }));
    rows.push({ name: `all:${e.id}`, r: assemble(all, 'alpha') });
  }
  const rawMin = pick(fixed, (_c, b) => b.length);
  rows.push({ name: 'per-term raw-min', r: assemble(rawMin, 'alpha'), note: distribution(rawMin) });
  rows.push({ name: '  + grouped order', r: assemble(rawMin, 'grouped') });

  const soloBr = fixed.map((c) => {
    const scored = [...c.alts.entries()].map(([id, b]) => [id, br(b, 9), b] as const);
    scored.sort((a, b) => a[1] - b[1]);
    return { ...c, enc: scored[0][0], bytes: scored[0][2] };
  });
  rows.push({ name: 'per-term solo-brotli', r: assemble(soloBr, 'alpha'), note: distribution(soloBr) });
  rows.push({ name: '  + grouped order', r: assemble(soloBr, 'grouped') });

  const allVint = fixed.map((c) => ({ ...c, enc: 'vint', bytes: c.alts.get('vint')! }));
  for (const o of ['df', 'dfdesc', 'firstdoc', 'sig'] as Order[]) {
    rows.push({ name: `all:vint order=${o}`, r: assemble(allVint, o) });
  }

  const restricted = (ids: string[]) =>
    fixed.map((c) => {
      let best = null as null | { id: string; bytes: Uint8Array };
      for (const id of ids) {
        const b = c.alts.get(id);
        if (b && (!best || b.length < best.bytes.length)) best = { id, bytes: b };
      }
      return { ...c, enc: best!.id, bytes: best!.bytes };
    });
  for (const ids of [['vint', 'ef'], ['vint', 'interp'], ['vint', 'bmap'], ['vint', 'for128']]) {
    const m = restricted(ids);
    const a = assemble(m, 'alpha');
    const g2 = assemble(m, 'grouped');
    rows.push({
      name: `mix ${ids.join('+')}`,
      r: a,
      note: `alpha ${a.br} / grouped ${g2.br}  ${distribution(m)}`,
    });
  }

  const g = greedy(rawMin, 'alpha', 150);
  rows.push({ name: 'greedy global', r: assemble(g, 'alpha'), note: distribution(g) });
  rows.push({ name: '  + grouped order', r: assemble(g, 'grouped') });

  table(`doc-ID stream — ${P.docs.length} docs, ${P.terms.length} terms`, rows);
}

// --------------------------------------------------------------- position stream
function positionsBench(P: Postings) {
  const max = P.docs.length - 1;
  type Group = { doc: number; positions: number[] };
  const build = (t: TermPostings) => {
    const groups: Group[] = t.postings;
    // A: interleaved varint [docGap, k, posGap...]
    const a: number[] = [];
    let prevDoc = 0;
    for (const g of groups) {
      writeVarint(a, g.doc - prevDoc);
      prevDoc = g.doc;
      writeVarint(a, g.positions.length);
      let prev = 0;
      for (const p of g.positions) {
        writeVarint(a, p - prev);
        prev = p;
      }
    }
    const A = Uint8Array.from(a);

    // B: columnar, counts and gaps as separate varint streams + a doc-id stream
    const docs: number[] = [];
    const counts: number[] = [];
    const gaps: number[] = [];
    prevDoc = 0;
    for (const g of groups) {
      writeVarint(docs, g.doc - prevDoc);
      prevDoc = g.doc;
      writeVarint(counts, g.positions.length);
      let prev = 0;
      for (const p of g.positions) {
        writeVarint(gaps, p - prev);
        prev = p;
      }
    }
    const B = Buffer.concat([Buffer.from(docs), Buffer.from(counts), Buffer.from(gaps)]);

    // C: columnar with for128 for counts and gaps
    const docsArr = groups.map((g) => g.doc);
    const countsArr = groups.map((g) => g.positions.length);
    const gapsArr: number[] = [];
    for (const g of groups) {
      let prev = 0;
      for (const p of g.positions) {
        gapsArr.push(p - prev);
        prev = p;
      }
    }
    const C = Buffer.concat([
      Buffer.from(for128.encode(docsArr, { count: docsArr.length, max })),
      Buffer.from(for128.encode(countsArr, { count: countsArr.length, max: Math.max(...countsArr) })),
      Buffer.from(for128.encode(gapsArr, { count: gapsArr.length, max: Math.max(...gapsArr) })),
    ]);

    // D: per-doc interpolative positions in [0, docLength]
    const d: number[] = [];
    prevDoc = 0;
    for (const g of groups) {
      writeVarint(d, g.doc - prevDoc);
      prevDoc = g.doc;
      writeVarint(d, g.positions.length);
      const b = interpolative.encode(g.positions, {
        count: g.positions.length,
        max: P.docLengths[g.doc],
      });
      pushBytes(d, b);
    }
    const D = Uint8Array.from(d);

    return { A, B, C, D };
  };

  const rows = [];
  const totals = { A: 0, B: 0, C: 0, D: 0 };
  const per = new Map<string, Uint8Array[]>([['A', []], ['B', []], ['C', []], ['D', []]]);
  for (const t of P.terms) {
    const r = build(t);
    for (const k of ['A', 'B', 'C', 'D'] as const) {
      totals[k] += r[k].length;
      per.get(k)!.push(r[k]);
    }
  }
  const names = { A: 'interleaved vint', B: 'columnar vint', C: 'columnar for128', D: 'per-doc interp' } as const;
  for (const k of ['A', 'B', 'C', 'D'] as const) {
    const buf = Buffer.concat(per.get(k)!.map((b) => Buffer.from(b)));
    rows.push({ name: names[k], r: { raw: totals[k], br: br(buf), gz: zlib.gzipSync(buf, { level: 9 }).length } });
  }

  // per-term choice among A/B/C/D
  const chosen: Choice[] = P.terms.map((t, i) => {
    const r = build(t);
    const alts = new Map(Object.entries(r).map(([k, v]) => [k, v]));
    const [id, bytes] = [...alts.entries()].sort((a, b) => a[1].length - b[1].length)[0];
    const docIds = t.postings.map((p) => p.doc);
    return {
      term: t.term,
      enc: id,
      bytes,
      alts,
      df: docIds.length,
      first: docIds[0] ?? 0,
      sig: docIds.slice(0, 3),
    };
  });
  const mix = assemble(chosen, 'alpha');
  rows.push({ name: 'per-term raw-min', r: mix, note: distribution(chosen) });
  rows.push({ name: '  + grouped order', r: assemble(chosen, 'grouped') });

  const colVint = chosen.map((c) => ({ ...c, enc: 'B', bytes: c.alts.get('B')! }));
  for (const o of ['df', 'dfdesc', 'firstdoc', 'sig'] as Order[]) {
    rows.push({ name: `columnar vint order=${o}`, r: assemble(colVint, o) });
  }

  table(`position stream — ${P.occurrences} occurrences`, rows);
}

function pushBytes(out: number[], bytes: Uint8Array) {
  for (const b of bytes) out.push(b);
}

// ----------------------------------------------------------------------- main
const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));
const textBytes = docs.reduce((a, d) => a + Buffer.byteLength(d.text), 0);
console.log(`site        ${SITE}`);
console.log(
  `corpus      ${docs.length} pages, ${P.occurrences} tokens, ${P.vocabularySize} terms, text ${(textBytes / 1024).toFixed(0)} KB utf8`,
);
console.log(`text br     ${br(Buffer.from(docs.map((d) => d.text).join('\u0000')))} B`);

docIdBench(P);
positionsBench(P);
