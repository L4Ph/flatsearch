import zlib from 'node:zlib';
import { writeVarint, VarintReader } from './bitio.ts';
import { open as openPDT, type OpenedPDT } from './pdt.ts';

/**
 * On-disk artifact.
 *
 *   [header 120 B][section 0][section 1]...
 *
 * Every section is compressed independently so a reader decompresses only what
 * a query needs. Terms live in a path-decomposed trie, which beat front-coding,
 * a DAWG and every integer codec we measured (see RESULTS.md).
 */
export const MAGIC = 'TPF1';
export const VERSION = 1;
export const HEADER_SIZE = 120;
export const MAX_SECTIONS = 8;
const TABLE_AT = 24;
const SLOT = 12;

export const Section = {
  dict: 0,
  postings: 1,
  postingLen: 2,
  meta: 3,
  text: 4,
  positions: 5,
} as const;

export const Flag = {
  hasText: 1 << 0,
  hasPositions: 1 << 1,
} as const;

const sectionName = (id: number): string =>
  Object.entries(Section).find(([, v]) => v === id)?.[0] ?? `section${id}`;

export interface SourceDoc {
  url: string;
  title: string;
  lang: string;
  text: string;
}

export interface IndexData {
  docs: SourceDoc[];
  /** Token count per document, needed for BM25. */
  lengths: number[];
  terms: string[];
  dict: Uint8Array;
  postings: Uint8Array;
  postingLen: Uint8Array;
  flags: number;
  positions?: Uint8Array;
  quality?: number;
}

const compress = (bytes: Uint8Array, quality: number): Uint8Array =>
  bytes.length === 0 ? bytes : zlib.brotliCompressSync(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: quality } });

function encodeMeta(docs: SourceDoc[], lengths: number[]): Uint8Array {
  const langs = [...new Set(docs.map((d) => d.lang))];
  const out: number[] = [];
  writeVarint(out, langs.length);
  for (const l of langs) {
    const b = Buffer.from(l);
    writeVarint(out, b.length);
    for (const x of b) out.push(x);
  }
  writeVarint(out, docs.length);
  const urls = docs.map((d) => Buffer.from(d.url));
  const titles = docs.map((d) => Buffer.from(d.title));
  for (const u of urls) writeVarint(out, u.length);
  for (const u of urls) for (const b of u) out.push(b);
  for (const t of titles) writeVarint(out, t.length);
  for (const t of titles) for (const b of t) out.push(b);
  for (const d of docs) writeVarint(out, langs.indexOf(d.lang));
  for (const l of lengths) writeVarint(out, l);
  return Uint8Array.from(out);
}

function encodeText(docs: SourceDoc[]): Uint8Array {
  const out: number[] = [];
  const encoded = docs.map((d) => Buffer.from(d.text));
  for (const b of encoded) writeVarint(out, b.length);
  for (const b of encoded) for (const x of b) out.push(x);
  return Uint8Array.from(out);
}

export function writeIndex(data: IndexData): { bytes: Uint8Array; stats: Record<string, number> } {
  const quality = data.quality ?? 11;
  const sections: Array<[number, Uint8Array]> = [
    [Section.dict, data.dict],
    [Section.postings, data.postings],
    [Section.postingLen, data.postingLen],
    [Section.meta, encodeMeta(data.docs, data.lengths)],
  ];
  if (data.flags & Flag.hasText) sections.push([Section.text, encodeText(data.docs)]);
  if (data.positions) sections.push([Section.positions, data.positions]);

  const packed = sections.map(([id, bytes]) => [id, compress(bytes, quality)] as const);
  const total = HEADER_SIZE + packed.reduce((a, [, b]) => a + b.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  const stats: Record<string, number> = {};

  for (let i = 0; i < 4; i++) bytes[i] = MAGIC.charCodeAt(i);
  bytes[4] = VERSION;
  bytes[5] = data.flags;
  view.setUint32(8, data.docs.length, true);
  view.setUint32(12, data.terms.length, true);
  view.setUint32(16, packed.length, true);

  let offset = HEADER_SIZE;
  for (let i = 0; i < packed.length; i++) {
    const [id, buf] = packed[i];
    const slot = TABLE_AT + i * SLOT;
    view.setUint8(slot, id);
    view.setUint32(slot + 4, offset, true);
    view.setUint32(slot + 8, buf.length, true);
    bytes.set(buf, offset);
    stats[sectionName(id)] = buf.length;
    offset += buf.length;
  }
  stats.header = HEADER_SIZE;
  stats.total = total;
  return { bytes, stats };
}

export interface Reader {
  readonly docCount: number;
  readonly termCount: number;
  readonly flags: number;
  readonly stats: Record<string, number>;
  postings(term: string): number[] | null;
  doc(i: number): { url: string; title: string; lang: string };
  /** Token count of document i. */
  length(i: number): number;
  /** Mean token count across documents. */
  readonly avgLength: number;
  text(i: number): string;
  completions(prefix: string, limit?: number): string[];
}

export function openIndex(bytes: Uint8Array): Reader {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) throw new Error('not a tinypagefind index');
  if (bytes[4] !== VERSION) throw new Error(`unsupported version ${bytes[4]}`);
  const flags = bytes[5];
  const docCount = view.getUint32(8, true);
  const termCount = view.getUint32(12, true);
  const sectionCount = view.getUint32(16, true);

  const slots = new Map<number, { offset: number; length: number }>();
  const stats: Record<string, number> = {};
  for (let i = 0; i < sectionCount; i++) {
    const slot = TABLE_AT + i * SLOT;
    const id = view.getUint8(slot);
    const offset = view.getUint32(slot + 4, true);
    const length = view.getUint32(slot + 8, true);
    slots.set(id, { offset, length });
    stats[sectionName(id)] = length;
  }

  const cache = new Map<number, Uint8Array>();
  const section = (id: number): Uint8Array => {
    const hit = cache.get(id);
    if (hit) return hit;
    const slot = slots.get(id);
    if (!slot) return new Uint8Array(0);
    const raw = bytes.subarray(slot.offset, slot.offset + slot.length);
    const out = slot.length === 0 ? raw : zlib.brotliDecompressSync(raw);
    cache.set(id, out);
    return out;
  };

  let pdtCache: OpenedPDT | null = null;
  const dict = (): OpenedPDT => (pdtCache ??= openPDT(section(Section.dict)));

  let offsets: Uint32Array | null = null;
  const postingOffsets = (): Uint32Array => {
    if (offsets) return offsets;
    const r = new VarintReader(section(Section.postingLen));
    offsets = new Uint32Array(termCount + 1);
    for (let i = 0; i < termCount; i++) offsets[i + 1] = offsets[i] + r.read();
    return offsets;
  };

  let postingsCache: Uint8Array | null = null;
  const postingsRaw = () => (postingsCache ??= section(Section.postings));

  interface Meta {
    urls: string[];
    titles: string[];
    langs: string[];
    langIdx: number[];
    lengths: number[];
    avgLength: number;
  }
  let metaCache: Meta | null = null;
  const meta = (): Meta => {
    if (metaCache) return metaCache;
    const raw = section(Section.meta);
    const r = new VarintReader(raw);
    const langCount = r.read();
    const langs: string[] = [];
    for (let i = 0; i < langCount; i++) {
      const len = r.read();
      const start = r.offset;
      langs.push(Buffer.from(raw.subarray(start, start + len)).toString('utf8'));
      r.seek(start + len);
    }
    const n = r.read();
    const readStrings = (): string[] => {
      const lens: number[] = [];
      for (let i = 0; i < n; i++) lens.push(r.read());
      const out: string[] = [];
      for (let i = 0; i < n; i++) {
        const start = r.offset;
        out.push(Buffer.from(raw.subarray(start, start + lens[i])).toString('utf8'));
        r.seek(start + lens[i]);
      }
      return out;
    };
    const urls = readStrings();
    const titles = readStrings();
    const langIdx: number[] = [];
    for (let i = 0; i < n; i++) langIdx.push(r.read());
    const lengths: number[] = [];
    for (let i = 0; i < n; i++) lengths.push(r.read());
    const avgLength = lengths.reduce((a, b) => a + b, 0) / Math.max(1, n);
    metaCache = { urls, titles, langs, langIdx, lengths, avgLength };
    return metaCache;
  };

  let textIndex: { lens: Uint32Array; base: number; raw: Uint8Array } | null = null;
  const textData = () => {
    if (textIndex) return textIndex;
    const raw = section(Section.text);
    const r = new VarintReader(raw);
    const lens = new Uint32Array(docCount + 1);
    for (let i = 0; i < docCount; i++) lens[i + 1] = lens[i] + r.read();
    textIndex = { lens, base: r.offset, raw };
    return textIndex;
  };

  return {
    docCount,
    termCount,
    flags,
    stats,
    get avgLength() {
      return meta().avgLength;
    },
    doc(i) {
      const m = meta();
      return { url: m.urls[i], title: m.titles[i], lang: m.langs[m.langIdx[i]] ?? 'und' };
    },
    length(i) {
      return meta().lengths[i];
    },
    text(i) {
      if (!(flags & Flag.hasText)) return '';
      const { lens, base, raw } = textData();
      return Buffer.from(raw.subarray(base + lens[i], base + lens[i + 1])).toString('utf8');
    },
    postings(term) {
      const id = dict().lookup(term);
      if (id === null) return null;
      const off = postingOffsets();
      const slice = postingsRaw().subarray(off[id], off[id + 1]);
      const r = new VarintReader(slice);
      const out: number[] = [];
      let prev = 0;
      while (r.offset < slice.length) {
        prev += r.read();
        out.push(prev);
      }
      return out;
    },
    completions(prefix, limit = 20) {
      const d = dict();
      return d
        .prefix(prefix)
        .slice(0, limit)
        .map((id) => d.keyOf(d.nodeOfTerm(id)));
    },
  };
}
