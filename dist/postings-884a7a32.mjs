// src/core/varint.ts
/** LEB128 and bit-width helpers for non-negative integers. */
function writeVarint(out, value) {
  while (value >= 128) {
    out.push((value & 127) | 128);
    value >>>= 7;
  }
  out.push(value);
}
var VarintReader = class {
  pos = 0;
  buf;
  constructor(buf) {
    this.buf = buf;
  }
  read() {
    let shift = 0;
    let value = 0;
    for (;;) {
      const b = this.pos < this.buf.length ? this.buf[this.pos++] : 0;
      value |= (b & 127) << shift;
      if ((b & 128) === 0) return value >>> 0;
      shift += 7;
      if (shift > 28) throw new Error("varint too long");
    }
  }
  get offset() {
    return this.pos;
  }
  seek(pos) {
    this.pos = pos;
  }
};
// src/core/bits.ts
/** MSB-first bit writer. Grows a byte array; `finish` pads the tail with zeros. */
var BitWriter = class {
  buf = /* @__PURE__ */ new Uint8Array(1024);
  len = 0;
  cur = 0;
  bits = 0;
  grow(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  writeBit(bit) {
    this.cur = (this.cur << 1) | (bit & 1);
    if (++this.bits === 8) {
      this.grow(1);
      this.buf[this.len++] = this.cur;
      this.cur = 0;
      this.bits = 0;
    }
  }
  writeBits(value, width) {
    for (let i = width - 1; i >= 0; i--) this.writeBit((value >>> i) & 1);
  }
  /** `zeros` zero bits followed by a one. */
  writeUnary(zeros) {
    for (let i = 0; i < zeros; i++) this.writeBit(0);
    this.writeBit(1);
  }
  writeBytes(bytes) {
    if (this.bits === 0) {
      this.grow(bytes.length);
      this.buf.set(bytes, this.len);
      this.len += bytes.length;
      return;
    }
    for (const b of bytes) this.writeBits(b, 8);
  }
  get byteLength() {
    return this.len + (this.bits > 0 ? 1 : 0);
  }
  finish() {
    if (this.bits > 0) {
      this.grow(1);
      this.buf[this.len++] = this.cur << (8 - this.bits);
      this.cur = 0;
      this.bits = 0;
    }
    return this.buf.slice(0, this.len);
  }
};
/** Mirror of BitWriter. Reading past the end yields zeros. */
var BitReader = class {
  pos = 0;
  cur = 0;
  bits = 0;
  buf;
  constructor(buf) {
    this.buf = buf;
  }
  readBit() {
    if (this.bits === 0) {
      this.cur = this.pos < this.buf.length ? this.buf[this.pos] : 0;
      this.pos++;
      this.bits = 8;
    }
    const bit = (this.cur >>> 7) & 1;
    this.cur = (this.cur << 1) & 255;
    this.bits--;
    return bit;
  }
  readBits(width) {
    let v = 0;
    for (let i = 0; i < width; i++) v = (v << 1) | this.readBit();
    return v;
  }
  /** Reads zeros until a one; returns the zero count. */
  readUnary() {
    let n = 0;
    while (this.readBit() === 0) n++;
    return n;
  }
};
/** LEB128 for non-negative integers. */
// src/core/pdt-read.ts
function readSections(bytes) {
  const reader = new VarintReader(bytes);
  const nodeCount = reader.read();
  const labelLens = [];
  for (let i = 0; i < nodeCount; i++) labelLens.push(reader.read());
  const labelStart = reader.offset;
  const totalLabels = labelLens.reduce((a, b) => a + b, 0);
  const labels = bytes.subarray(labelStart, labelStart + totalLabels);
  const topologyLength = Math.ceil((nodeCount * 2) / 8);
  const terminalLength = Math.ceil(nodeCount / 8);
  const topologyAt = labelStart + totalLabels;
  return {
    nodeCount,
    labelLens,
    labels,
    topology: bytes.subarray(topologyAt, topologyAt + topologyLength),
    terminal: bytes.subarray(
      topologyAt + topologyLength,
      topologyAt + topologyLength + terminalLength,
    ),
  };
}
function labelAccessor(labels, labelLens, nodeCount) {
  const offsets = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) offsets[i + 1] = offsets[i] + labelLens[i];
  const decoder = new TextDecoder();
  return (i) => decoder.decode(labels.subarray(offsets[i], offsets[i + 1]));
}
/** Balanced parentheses give both subtree extents and parent links in 2 bits/node. */
function parseTopology(topology, nodeCount) {
  const subtree = new Int32Array(nodeCount).fill(-1);
  const parent = new Int32Array(nodeCount).fill(-1);
  const reader = new BitReader(topology);
  const stack = [];
  let next = 0;
  for (let bit = 0; bit < nodeCount * 2; bit++)
    if (reader.readBit() === 1) {
      const node = next++;
      parent[node] = stack.length > 0 ? (stack.at(-1) ?? -1) : -1;
      stack.push(node);
    } else {
      const opening = stack.pop() ?? -1;
      if (opening >= 0) subtree[opening] = next - opening - 1;
    }
  return {
    subtree,
    parent,
  };
}
/** Terminals in preorder are the sorted terms, so rank == term id. */
function indexTerminals(terminal, nodeCount) {
  const termId = new Int32Array(nodeCount).fill(-1);
  let termCount = 0;
  for (let i = 0; i < nodeCount; i++) if ((terminal[i >> 3] & (1 << (i & 7))) !== 0) termCount++;
  const rankToNode = new Int32Array(Math.max(1, termCount));
  let next = 0;
  for (let i = 0; i < nodeCount; i++)
    if ((terminal[i >> 3] & (1 << (i & 7))) !== 0) {
      termId[i] = next;
      rankToNode[next] = i;
      next++;
    }
  return {
    termId,
    rankToNode,
  };
}
function parse(bytes) {
  const { nodeCount, labelLens, labels, topology, terminal } = readSections(bytes);
  const { subtree, parent } = parseTopology(topology, nodeCount);
  const { termId, rankToNode } = indexTerminals(terminal, nodeCount);
  return {
    nodeCount,
    labelOf: labelAccessor(labels, labelLens, nodeCount),
    subtree,
    parent,
    termId,
    rankToNode,
  };
}
function traversal(parsed) {
  const children = (node) => {
    const start = node < 0 ? 0 : node + 1;
    const last = node < 0 ? parsed.nodeCount - 1 : node + parsed.subtree[node];
    const out = [];
    for (let child = start; child <= last; child += 1 + parsed.subtree[child]) out.push(child);
    return out;
  };
  /** Exact descent: the key must consume whole labels. */
  const descend = (key) => {
    let pos = 0;
    let node = -1;
    while (pos < key.length) {
      let hit = -1;
      for (const child of children(node)) {
        const label = parsed.labelOf(child);
        if (key.startsWith(label, pos)) {
          hit = child;
          pos += label.length;
          break;
        }
      }
      if (hit < 0) return null;
      node = hit;
    }
    return node;
  };
  /** Prefix descent: the key may stop in the middle of a label. */
  const descendPrefix = (key) => {
    let pos = 0;
    let node = -1;
    while (pos < key.length) {
      let hit = -1;
      for (const child of children(node)) {
        const label = parsed.labelOf(child);
        if (key.startsWith(label, pos)) {
          hit = child;
          pos += label.length;
          break;
        }
        if (label.startsWith(key.slice(pos))) return child;
      }
      if (hit < 0) return null;
      node = hit;
    }
    return node;
  };
  const termsUnder = (node) => {
    const out = [];
    const walk = (i) => {
      if (parsed.termId[i] >= 0) out.push(parsed.termId[i]);
      for (const child of children(i)) walk(child);
    };
    walk(node);
    return out;
  };
  return {
    children,
    descend,
    descendPrefix,
    termsUnder,
  };
}
function open(bytes) {
  const parsed = parse(bytes);
  const { descend, descendPrefix, termsUnder } = traversal(parsed);
  return {
    nodeCount: parsed.nodeCount,
    labelOf: (i) => parsed.labelOf(i),
    keyOf(node) {
      const parts = [];
      for (let n = node; n >= 0; n = parsed.parent[n]) parts.push(parsed.labelOf(n));
      return parts.toReversed().join("");
    },
    nodeOfTerm(id) {
      return parsed.rankToNode[id] ?? -1;
    },
    lookup(key) {
      const node = descend(key);
      if (node === null || node < 0) return null;
      return parsed.termId[node] >= 0 ? parsed.termId[node] : null;
    },
    prefix(prefix) {
      const node = descendPrefix(prefix);
      if (node === null || node < 0) return [];
      return termsUnder(node).toSorted((a, b) => a - b);
    },
  };
}
// src/core/format.ts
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
const MAGIC = "TPF1";
const Section = {
  dict: 0,
  postings: 1,
  postingLen: 2,
  meta: 3,
  text: 4,
  positions: 5,
};
const Flag = {
  hasText: 1,
  hasPositions: 2,
};
const sectionName = (id) =>
  Object.entries(Section).find(([, v]) => v === id)?.[0] ?? `section${id}`;
function parseHeader(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < 4; i++)
    if (bytes[i] !== "TPF1".codePointAt(i)) throw new Error("not a tinypagefind index");
  if (bytes[4] !== 1) throw new Error(`unsupported version ${bytes[4]}`);
  const sectionCount = view.getUint32(16, true);
  const slots = /* @__PURE__ */ new Map();
  const stats = {};
  for (let i = 0; i < sectionCount; i++) {
    const slot = 24 + i * 12;
    const id = view.getUint8(slot);
    const offset = view.getUint32(slot + 4, true);
    const length = view.getUint32(slot + 8, true);
    slots.set(id, {
      offset,
      length,
    });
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
function makeSections(bytes, slots) {
  const cache = /* @__PURE__ */ new Map();
  return (id) => {
    const hit = cache.get(id);
    if (hit) return hit;
    const slot = slots.get(id);
    const raw =
      slot === void 0
        ? /* @__PURE__ */ new Uint8Array(0)
        : bytes.subarray(slot.offset, slot.offset + slot.length);
    cache.set(id, raw);
    return raw;
  };
}
function decodeMeta(raw) {
  const reader = new VarintReader(raw);
  const langCount = reader.read();
  const langs = [];
  for (let i = 0; i < langCount; i++) langs.push(readString(reader, raw));
  const docCount = reader.read();
  const readStrings = () => {
    const lengths = [];
    for (let i = 0; i < docCount; i++) lengths.push(reader.read());
    return lengths.map((length) => readSized(reader, raw, length));
  };
  const urls = readStrings();
  const titles = readStrings();
  const langIdx = [];
  for (let i = 0; i < docCount; i++) langIdx.push(reader.read());
  const lengths = [];
  for (let i = 0; i < docCount; i++) lengths.push(reader.read());
  return {
    urls,
    titles,
    langs,
    langIdx,
    lengths,
    avgLength: lengths.reduce((a, b) => a + b, 0) / Math.max(1, docCount),
  };
}
function readString(reader, raw) {
  return readSized(reader, raw, reader.read());
}
function readSized(reader, raw, length) {
  const start = reader.offset;
  const value = decoder.decode(raw.subarray(start, start + length));
  reader.seek(start + length);
  return value;
}
function decodeTextIndex(raw, docCount) {
  const reader = new VarintReader(raw);
  const lens = new Uint32Array(docCount + 1);
  for (let i = 0; i < docCount; i++) lens[i + 1] = lens[i] + reader.read();
  return {
    lens,
    base: reader.offset,
    raw,
  };
}
function decodePostings(slice) {
  const reader = new VarintReader(slice);
  const ids = [];
  let prev = 0;
  while (reader.offset < slice.length) {
    prev += reader.read();
    ids.push(prev);
  }
  return ids;
}
function openIndex(bytes) {
  const header = parseHeader(bytes);
  const section = makeSections(bytes, header.slots);
  let dictCache = null;
  const dict = () => (dictCache ??= open(section(Section.dict)));
  let offsets = null;
  const postingOffsets = () => {
    if (offsets) return offsets;
    const reader = new VarintReader(section(Section.postingLen));
    const table = new Uint32Array(header.termCount + 1);
    for (let i = 0; i < header.termCount; i++) table[i + 1] = table[i] + reader.read();
    offsets = table;
    return table;
  };
  let metaCache = null;
  const meta = () => (metaCache ??= decodeMeta(section(Section.meta)));
  let textCache = null;
  const textIndex = () => (textCache ??= decodeTextIndex(section(Section.text), header.docCount));
  const hasText = (header.flags & Flag.hasText) !== 0;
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
      return {
        url: m.urls[i],
        title: m.titles[i],
        lang: m.langs[m.langIdx[i]] ?? "und",
      };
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
    completions(prefix, limit = 20) {
      const trie = dict();
      return trie
        .prefix(prefix)
        .slice(0, limit)
        .map((id) => trie.keyOf(trie.nodeOfTerm(id)));
    },
  };
}
// src/core/postings.ts
const IGNORED = /* @__PURE__ */ new Set([
  "の",
  "を",
  "に",
  "が",
  "は",
  "で",
  "と",
  "も",
  "や",
  "へ",
  "から",
  "まで",
]);
/** ICU word segmentation. Requires full-icu (Node ships it since 13). */
function icuTokenizer(opts = {}) {
  const seg = new Intl.Segmenter("ja", { granularity: "word" });
  return {
    id: "icu",
    tokenize(text) {
      const out = [];
      for (const s of seg.segment(text)) {
        if (s.isWordLike !== true) continue;
        if (opts.dropParticles === true && IGNORED.has(s.segment)) continue;
        out.push(s.segment.normalize("NFKC").toLowerCase());
      }
      return out;
    },
  };
}
/**
 * Character-class runs: CJK runs become overlapping bigrams, latin/digit runs
 * stay whole. Works without ICU and never requires build/runtime agreement.
 */
const CJK = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
const isCJK = (c) => CJK.test(c);
function bigramTokenizer() {
  return {
    id: "bigram",
    tokenize(text) {
      const s = text
        .normalize("NFKC")
        .toLowerCase()
        .replaceAll(/[\u30A1-\u30F6]/gu, (c) => String.fromCodePoint((c.codePointAt(0) ?? 0) - 96));
      const out = [];
      let i = 0;
      while (i < s.length) {
        const c = s[i];
        if (isCJK(c)) {
          let j = i;
          while (j < s.length && isCJK(s[j])) j++;
          const run = s.slice(i, j);
          if (run.length === 1) out.push(run);
          else for (let k = 0; k < run.length - 1; k++) out.push(run.slice(k, k + 2));
          i = j;
          continue;
        }
        if (/[a-z0-9]/u.test(c)) {
          let j = i;
          while (j < s.length && /[a-z0-9_+#.-]/u.test(s[j])) j++;
          out.push(s.slice(i, j));
          i = j;
          continue;
        }
        i++;
      }
      return out;
    },
  };
}
function buildPostings(docs, tokenizer) {
  const byTerm = /* @__PURE__ */ new Map();
  const docLengths = [];
  let occurrences = 0;
  docs.forEach((d, docId) => {
    let pos = 0;
    for (const term of tokenizer.tokenize(d.text)) {
      if (term.length === 0) continue;
      pos++;
      let m = byTerm.get(term);
      if (!m) {
        m = /* @__PURE__ */ new Map();
        byTerm.set(term, m);
      }
      let list = m.get(docId);
      if (!list) m.set(docId, (list = []));
      list.push(pos);
      occurrences++;
    }
    docLengths.push(pos);
  });
  const terms = [...byTerm.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([term, m]) => ({
      term,
      postings: [...m.entries()]
        .toSorted(([a], [b]) => a - b)
        .map(([doc, positions]) => ({
          doc,
          positions,
        })),
    }));
  return {
    docs,
    terms,
    occurrences,
    vocabularySize: terms.length,
    docLengths,
  };
}
export {
  MAGIC as a,
  sectionName as c,
  Flag as i,
  BitWriter as l,
  buildPostings as n,
  Section as o,
  icuTokenizer as r,
  openIndex as s,
  bigramTokenizer as t,
  writeVarint as u,
};

//# sourceMappingURL=postings-884a7a32.mjs.map
