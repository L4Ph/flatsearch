import {
  c as sectionName,
  i as Flag,
  l as BitWriter,
  n as buildPostings,
  o as Section,
  r as icuTokenizer,
  s as openIndex,
  u as writeVarint,
} from "./postings-884a7a32.mjs";
// src/core/pdt-write.ts
/** Building side of the path-decomposed trie. The reader lives in pdt-read.ts
 *  so the browser runtime never bundles the writer. */
function buildTrie(terms) {
  const root = {
    term: false,
    children: /* @__PURE__ */ new Map(),
  };
  for (const term of terms) {
    let node = root;
    for (const ch of term) {
      let next = node.children.get(ch);
      if (!next)
        node.children.set(
          ch,
          (next = {
            term: false,
            children: /* @__PURE__ */ new Map(),
          }),
        );
      node = next;
    }
    node.term = true;
  }
  return root;
}
/** Collapse single-child chains and emit nodes in preorder. */
function pack(root) {
  const nodes = [];
  const visit = (start, edge) => {
    let label = edge;
    let cur = start;
    while (!cur.term && cur.children.size === 1) {
      const [[ch, next]] = [...cur.children.entries()];
      label += ch;
      cur = next;
    }
    const idx = nodes.length;
    nodes.push({
      label,
      terminal: cur.term,
      subtree: 0,
    });
    for (const [ch, next] of cur.children) visit(next, ch);
    nodes[idx].subtree = nodes.length - idx - 1;
  };
  for (const [ch, next] of root.children) visit(next, ch);
  const labels = [];
  const labelLens = [];
  const terminal = new Uint8Array(Math.ceil(nodes.length / 8));
  for (const [i, n] of nodes.entries()) {
    const bytes = new TextEncoder().encode(n.label);
    writeVarint(labelLens, bytes.length);
    for (const b of bytes) labels.push(b);
    if (n.terminal) terminal[i >> 3] |= 1 << (i & 7);
  }
  const w = new BitWriter();
  const emit = (i) => {
    w.writeBit(1);
    const last = i + nodes[i].subtree;
    for (let c = i + 1; c <= last; c += 1 + nodes[c].subtree) emit(c);
    w.writeBit(0);
  };
  for (let c = 0; c < nodes.length; c += 1 + nodes[c].subtree) emit(c);
  return {
    labels: Uint8Array.from(labels),
    labelLens,
    topology: w.finish(),
    terminal,
    nodeCount: nodes.length,
  };
}
function serialize(p) {
  const head = [];
  writeVarint(head, p.nodeCount);
  for (const l of p.labelLens) writeVarint(head, l);
  const out = new Uint8Array(head.length + p.labels.length + p.topology.length + p.terminal.length);
  out.set(Uint8Array.from(head), 0);
  out.set(p.labels, head.length);
  out.set(p.topology, head.length + p.labels.length);
  out.set(p.terminal, head.length + p.labels.length + p.topology.length);
  return out;
}
// src/core/write.ts
const encoder = new TextEncoder();
function encodeMeta(docs, lengths) {
  const langs = [...new Set(docs.map((d) => d.lang))];
  const out = [];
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
function encodeText(docs) {
  const out = [];
  const encoded = docs.map((d) => encoder.encode(d.text));
  for (const b of encoded) writeVarint(out, b.length);
  for (const b of encoded) for (const x of b) out.push(x);
  return Uint8Array.from(out);
}
function writeIndex(data) {
  const sections = [
    [Section.dict, data.dict],
    [Section.postings, data.postings],
    [Section.postingLen, data.postingLen],
    [Section.meta, encodeMeta(data.docs, data.lengths)],
  ];
  if (data.flags & Flag.hasText) sections.push([Section.text, encodeText(data.docs)]);
  if (data.positions) sections.push([Section.positions, data.positions]);
  if (sections.length > 8) throw new Error(`tinypagefind: at most 8 sections`);
  const packed = sections;
  const total = 120 + packed.reduce((a, [, b]) => a + b.length, 0);
  const bytes = new Uint8Array(total);
  const view = new DataView(bytes.buffer);
  const stats = {};
  for (let i = 0; i < 4; i++) bytes[i] = "TPF1".codePointAt(i) ?? 0;
  bytes[4] = 1;
  bytes[5] = data.flags;
  view.setUint32(8, data.docs.length, true);
  view.setUint32(12, data.terms.length, true);
  view.setUint32(16, packed.length, true);
  let offset = 120;
  for (let i = 0; i < packed.length; i++) {
    const [id, buf] = packed[i];
    const slot = 24 + i * 12;
    view.setUint8(slot, id);
    view.setUint32(slot + 4, offset, true);
    view.setUint32(slot + 8, buf.length, true);
    bytes.set(buf, offset);
    stats[sectionName(id)] = buf.length;
    offset += buf.length;
  }
  stats.header = 120;
  stats.total = total;
  return {
    bytes,
    stats,
  };
}
// src/core/build.ts
/**
 * Build the artifact.
 *
 * No positions by default: with the text on the client they cost 38 KB and buy
 * nothing measurable (RESULTS.md sections 8-10).
 */
function buildIndex(docs, opts = {}) {
  const started = performance.now();
  const tokenizer = opts.tokenizer ?? icuTokenizer({ dropParticles: true });
  const withText = opts.text ?? true;
  const withPositions = opts.positions ?? false;
  const P = buildPostings(docs, tokenizer);
  const terms = P.terms.map((t) => t.term);
  const dict = serialize(pack(buildTrie(terms)));
  const postings = [];
  const postingLen = [];
  for (const t of P.terms) {
    const ids = t.postings.map((p) => p.doc);
    const encoded = [];
    let prev = 0;
    for (const id of ids) {
      writeVarint(encoded, id - prev);
      prev = id;
    }
    for (const b of encoded) postings.push(b);
    writeVarint(postingLen, encoded.length);
  }
  let flags = 0;
  if (withText) flags |= Flag.hasText;
  if (withPositions) flags |= Flag.hasPositions;
  const { bytes, stats } = writeIndex({
    docs,
    lengths: P.docLengths,
    terms,
    dict,
    postings: Uint8Array.from(postings),
    postingLen: Uint8Array.from(postingLen),
    flags,
  });
  return {
    bytes,
    stats,
    termCount: terms.length,
    docCount: docs.length,
    buildMs: performance.now() - started,
  };
}
/** Convenience for tests: build, then open. */
function buildAndOpen(docs, opts = {}) {
  const result = buildIndex(docs, opts);
  return {
    reader: openIndex(result.bytes),
    result,
  };
}
export { buildIndex as n, buildAndOpen as t };

//# sourceMappingURL=build-5dab3290.mjs.map
