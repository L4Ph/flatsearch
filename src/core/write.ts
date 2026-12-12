import { writeVarint } from "./varint.ts";
import {
  Flag,
  HEADER_SIZE,
  MAGIC,
  MAX_SECTIONS,
  Section,
  SLOT,
  TABLE_AT,
  VERSION,
  sectionName,
} from "./format.ts";
import type { Doc } from "./doc.ts";

const encoder = new TextEncoder();

export interface IndexData {
  docs: Doc[];
  /** Token count per document, needed for BM25. */
  lengths: number[];
  terms: string[];
  dict: Uint8Array;
  postings: Uint8Array;
  postingLen: Uint8Array;
  flags: number;
  positions?: Uint8Array;
}

function encodeMeta(docs: Doc[], lengths: number[]): Uint8Array {
  const langs = [...new Set(docs.map((d) => d.lang))];
  const out: number[] = [];
  writeVarint(out, langs.length);
  for (const l of langs) {
    const b = encoder.encode(l);
    writeVarint(out, b.length);
    for (const x of b) out.push(x);
  }
  writeVarint(out, docs.length);
  const urls = docs.map((d) => encoder.encode(d.url));
  const titles = docs.map((d) => encoder.encode(d.title));
  for (const u of urls) writeVarint(out, u.length);
  for (const u of urls) for (const b of u) out.push(b);
  for (const t of titles) writeVarint(out, t.length);
  for (const t of titles) for (const b of t) out.push(b);
  for (const d of docs) writeVarint(out, langs.indexOf(d.lang));
  for (const l of lengths) writeVarint(out, l);
  return Uint8Array.from(out);
}

function encodeText(docs: Doc[]): Uint8Array {
  const out: number[] = [];
  const encoded = docs.map((d) => encoder.encode(d.text));
  for (const b of encoded) writeVarint(out, b.length);
  for (const b of encoded) for (const x of b) out.push(x);
  return Uint8Array.from(out);
}

export function writeIndex(data: IndexData): { bytes: Uint8Array; stats: Record<string, number> } {
  const sections: Array<[number, Uint8Array]> = [
    [Section.dict, data.dict],
    [Section.postings, data.postings],
    [Section.postingLen, data.postingLen],
    [Section.meta, encodeMeta(data.docs, data.lengths)],
  ];
  if (data.flags & Flag.hasText) sections.push([Section.text, encodeText(data.docs)]);
  if (data.positions) sections.push([Section.positions, data.positions]);

  if (sections.length > MAX_SECTIONS)
    throw new Error(`tinypagefind: at most ${MAX_SECTIONS} sections`);
  const packed = sections;
  const total = HEADER_SIZE + packed.reduce((a, [, b]) => a + b.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  const stats: Record<string, number> = {};

  for (let i = 0; i < 4; i++) bytes[i] = MAGIC.codePointAt(i) ?? 0;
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
