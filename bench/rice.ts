/**
 * Position encoding: varint gaps vs parametric (Golomb-Rice) codes.
 *
 * Positions inside a document are roughly uniform, so the gaps are roughly
 * geometric with mean L/(k+1). A Rice code with b = log2(mean gap) is close to
 * optimal for that shape, and b is derivable from (L, k) so it costs no bits.
 *
 *   node bench/rice.ts [siteDir]
 */
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { loadSite } from '../src/corpus.ts';
import { buildPostings, icuTokenizer } from '../src/postings.ts';
import { BitWriter, writeVarint, bitsNeeded } from '../src/bitio.ts';

const SITE = process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), 'git/copainter/docs-site/dist');
const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));

/** b such that 2^b is close to the mean gap L/(k+1). */
function riceParam(L: number, k: number): number {
  if (k <= 0) return 0;
  const mean = Math.max(1, L / (k + 1));
  return Math.max(0, Math.floor(Math.log2(mean)));
}

function rice(w: BitWriter, value: number, b: number) {
  const q = value >>> b;
  for (let i = 0; i < q; i++) w.writeBit(1);
  w.writeBit(0);
  if (b > 0) w.writeBits(value & ((1 << b) - 1), b);
}

const variants = {
  /** first position fixed-width, the rest as delta gaps */
  rice: () => {
    const w = new BitWriter();
    for (const t of P.terms) {
      for (const p of t.postings) {
        const L = P.docLengths[p.doc];
        const ps = p.positions;
        const width = bitsNeeded(L);
        w.writeBits(ps[0], width);
        const b = riceParam(L, ps.length);
        for (let i = 1; i < ps.length; i++) rice(w, ps[i] - ps[i - 1] - 1, b);
      }
    }
    return w.finish();
  },
  /** same, but the first position is also coded as a gap from the block start */
  riceAll: () => {
    const w = new BitWriter();
    for (const t of P.terms) {
      for (const p of t.postings) {
        const L = P.docLengths[p.doc];
        const ps = p.positions;
        const b = riceParam(L, ps.length);
        rice(w, ps[0], b);
        for (let i = 1; i < ps.length; i++) rice(w, ps[i] - ps[i - 1] - 1, b);
      }
    }
    return w.finish();
  },
  /** enumerative: shared bit stream, k from the counts stream */
  interp: () => {
    const w = new BitWriter();
    for (const t of P.terms) {
      for (const p of t.postings) {
        const L = P.docLengths[p.doc] - 1;
        const ps = p.positions.map((x) => x - 1);
        const enc = (lo: number, hi: number, i: number, j: number) => {
          if (i >= j) return;
          const mid = (i + j) >> 1;
          const low = lo + (mid - i);
          const high = hi - (j - 1 - mid);
          w.writeBits(ps[mid] - low, bitsNeeded(high - low));
          enc(lo, ps[mid] - 1, i, mid);
          enc(ps[mid] + 1, hi, mid + 1, j);
        };
        enc(0, L, 0, ps.length);
      }
    }
    return w.finish();
  },
  /** varint gaps (current baseline), interleaved per group */
  varint: () => {
    const out: number[] = [];
    for (const t of P.terms) {
      for (const p of t.postings) {
        writeVarint(out, p.positions.length);
        let prev = 0;
        for (const x of p.positions) {
          writeVarint(out, x - prev);
          prev = x;
        }
      }
    }
    return Uint8Array.from(out);
  },
  /** columnar varint: counts and gaps apart */
  columnar: () => {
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
    return Uint8Array.from([...counts, ...gaps]);
  },
};

const lgamma = (n: number) => {
  if (n < 10) {
    let s = 0;
    for (let i = 2; i <= n; i++) s += Math.log(i);
    return s;
  }
  return (n - 0.5) * Math.log(n) - n + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * n);
};
const log2C = (n: number, k: number) => (lgamma(n + 1) - lgamma(k + 1) - lgamma(n - k + 1)) / Math.LN2;

let floorBits = 0;
let occ = 0;
let groups = 0;
for (const t of P.terms) {
  for (const p of t.postings) {
    floorBits += log2C(P.docLengths[p.doc], p.positions.length);
    occ += p.positions.length;
    groups++;
  }
}

console.log(`occurrences ${occ}, groups ${groups}`);
console.log(`combinatorial floor ${(floorBits / 8).toFixed(0)} B (includes k)\n`);
console.log(`${'encoding'.padEnd(16)}${pad('raw', 9)}${pad('brotli', 9)}${pad('bits/occ', 9)}`);
for (const [name, fn] of Object.entries(variants)) {
  const bytes = fn();
  const b = br(bytes);
  console.log(`${name.padEnd(16)}${pad(bytes.length, 9)}${pad(b, 9)}${pad(((b * 8) / occ).toFixed(2), 9)}`);
}
