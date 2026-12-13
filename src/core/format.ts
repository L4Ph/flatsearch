import { VarintReader } from "./varint.ts";
import { open as openPDT, type OpenedPDT } from "./pdt-read.ts";

const decoder = new TextDecoder();

/**
 * On-disk artifact.
 *
 *   [header 120 B][section 0][section 1]...
 *
 * Sections are stored uncompressed: the transport compresses the whole file
 * (HTTP Content-Encoding: br), which measured *smaller* than per-section
 * brotli and removes the decompressor from the runtime entirely. Terms live in
 * a path-decomposed trie, which beat front-coding, a DAWG and every integer
 * codec we measured (see RESULTS.md).
 */
export const MAGIC = "TPF1";
export const VERSION = 1;
export const HEADER_SIZE = 120;
export const MAX_SECTIONS = 8;
export const TABLE_AT = 24;
export const SLOT = 12;

export const Section = {
  dict: 0,
  postings: 1,
  postingLen: 2,
  meta: 3,
  text: 4,
  /** Reserved. flatsearch ships text instead of positions, so this stays empty. */
  positions: 5,
} as const;

export const Flag = {
  hasText: 1,
  hasPositions: 2,
} as const;

export const sectionName = (id: number): string =>
  Object.entries(Section).find(([, v]) => v === id)?.[0] ?? `section${id}`;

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
  /** Terms in the dictionary that start with `prefix`, in term order. */
  termsWithPrefix(prefix: string, limit?: number): string[];
  /** Same as termsWithPrefix, kept for autocomplete callers. */
  completions(prefix: string, limit?: number): string[];
}

interface Header {
  flags: number;
  docCount: number;
  termCount: number;
  slots: Map<number, { offset: number; length: number }>;
  stats: Record<string, number>;
}

function parseHeader(bytes: Uint8Array): Header {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < 4; i++)
    if (bytes[i] !== MAGIC.codePointAt(i)) throw new Error("not a flatsearch index");
  if (bytes[4] !== VERSION) throw new Error(`unsupported version ${bytes[4]}`);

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
  return {
    flags: bytes[5],
    docCount: view.getUint32(8, true),
    termCount: view.getUint32(12, true),
    slots,
    stats,
  };
}

/** Memoised section access. Sections are stored raw, so this is just a slice. */
function makeSections(bytes: Uint8Array, slots: Header["slots"]): (id: number) => Uint8Array {
  const cache = new Map<number, Uint8Array>();
  return (id) => {
    const hit = cache.get(id);
    if (hit) return hit;
    const slot = slots.get(id);
    const raw =
      slot === undefined
        ? new Uint8Array(0)
        : bytes.subarray(slot.offset, slot.offset + slot.length);
    cache.set(id, raw);
    return raw;
  };
}

interface Meta {
  urls: string[];
  titles: string[];
  langs: string[];
  langIdx: number[];
  lengths: number[];
  avgLength: number;
}

function decodeMeta(raw: Uint8Array): Meta {
  const reader = new VarintReader(raw);
  const langCount = reader.read();
  const langs: string[] = [];
  for (let i = 0; i < langCount; i++) langs.push(readString(reader, raw));

  const docCount = reader.read();
  const readStrings = (): string[] => {
    const lengths: number[] = [];
    for (let i = 0; i < docCount; i++) lengths.push(reader.read());
    return lengths.map((length) => readSized(reader, raw, length));
  };
  const urls = readStrings();
  const titles = readStrings();

  const langIdx: number[] = [];
  for (let i = 0; i < docCount; i++) langIdx.push(reader.read());
  const lengths: number[] = [];
  for (let i = 0; i < docCount; i++) lengths.push(reader.read());
  const avgLength = lengths.reduce((a, b) => a + b, 0) / Math.max(1, docCount);
  return { urls, titles, langs, langIdx, lengths, avgLength };
}

function readString(reader: VarintReader, raw: Uint8Array): string {
  return readSized(reader, raw, reader.read());
}

function readSized(reader: VarintReader, raw: Uint8Array, length: number): string {
  const start = reader.offset;
  const value = decoder.decode(raw.subarray(start, start + length));
  reader.seek(start + length);
  return value;
}

interface TextIndex {
  lens: Uint32Array;
  base: number;
  raw: Uint8Array;
}

function decodeTextIndex(raw: Uint8Array, docCount: number): TextIndex {
  const reader = new VarintReader(raw);
  const lens = new Uint32Array(docCount + 1);
  for (let i = 0; i < docCount; i++) lens[i + 1] = lens[i] + reader.read();
  return { lens, base: reader.offset, raw };
}

function decodePostings(slice: Uint8Array): number[] {
  const reader = new VarintReader(slice);
  const ids: number[] = [];
  let prev = 0;
  while (reader.offset < slice.length) {
    prev += reader.read();
    ids.push(prev);
  }
  return ids;
}

export function openIndex(bytes: Uint8Array): Reader {
  const header = parseHeader(bytes);
  const section = makeSections(bytes, header.slots);

  let dictCache: OpenedPDT | null = null;
  const dict = (): OpenedPDT => (dictCache ??= openPDT(section(Section.dict)));

  let offsets: Uint32Array | null = null;
  const postingOffsets = (): Uint32Array => {
    if (offsets) return offsets;
    const reader = new VarintReader(section(Section.postingLen));
    const table = new Uint32Array(header.termCount + 1);
    for (let i = 0; i < header.termCount; i++) table[i + 1] = table[i] + reader.read();
    offsets = table;
    return table;
  };

  let metaCache: Meta | null = null;
  const meta = (): Meta => (metaCache ??= decodeMeta(section(Section.meta)));

  let textCache: TextIndex | null = null;
  const textIndex = (): TextIndex =>
    (textCache ??= decodeTextIndex(section(Section.text), header.docCount));

  const hasText = (header.flags & Flag.hasText) !== 0;

  const termsWithPrefix = (prefix: string, limit = 64): string[] => {
    const trie = dict();
    return trie
      .prefix(prefix)
      .slice(0, limit)
      .map((id) => trie.keyOf(trie.nodeOfTerm(id)));
  };

  return {
    docCount: header.docCount,
    termCount: header.termCount,
    flags: header.flags,
    stats: header.stats,
    get avgLength() {
      return meta().avgLength;
    },
    doc(i) {
      const m = meta();
      return { url: m.urls[i], title: m.titles[i], lang: m.langs[m.langIdx[i]] ?? "und" };
    },
    length(i) {
      return meta().lengths[i];
    },
    text(i) {
      if (!hasText) return "";
      const { lens, base, raw } = textIndex();
      return decoder.decode(raw.subarray(base + lens[i], base + lens[i + 1]));
    },
    postings(term) {
      const id = dict().lookup(term);
      if (id === null) return null;
      const table = postingOffsets();
      return decodePostings(section(Section.postings).subarray(table[id], table[id + 1]));
    },
    termsWithPrefix,
    completions(prefix, limit = 20) {
      return termsWithPrefix(prefix, limit);
    },
  };
}
