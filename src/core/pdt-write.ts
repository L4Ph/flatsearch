/** Building side of the path-decomposed trie. The reader lives in pdt-read.ts
 *  so the browser runtime never bundles the writer. */
import { BitWriter } from "./bits.ts";
import { writeVarint } from "./varint.ts";

/**
 * Path-decomposed trie (PDT) over a sorted term set.
 *
 * Each node stores a *path* — a run of characters with no branching — instead
 * of a single character. That shares prefixes and, through the shared suffix of
 * paths, part of the vocabulary that front-coding cannot share.
 *
 * Topology is balanced parentheses (2 bits per node). Terminals are a bitmap
 * whose rank in preorder is the term id, so ids are never stored.
 */
export interface PackedPDT {
  labels: Uint8Array;
  labelLens: number[];
  topology: Uint8Array;
  terminal: Uint8Array;
  nodeCount: number;
}

interface TrieNode {
  term: boolean;
  children: Map<string, TrieNode>;
}

interface FlatNode {
  label: string;
  terminal: boolean;
  subtree: number;
}

export function buildTrie(terms: string[]): TrieNode {
  const root: TrieNode = { term: false, children: new Map() };
  for (const term of terms) {
    let node = root;
    for (const ch of term) {
      let next = node.children.get(ch);
      if (!next) node.children.set(ch, (next = { term: false, children: new Map() }));
      node = next;
    }
    node.term = true;
  }
  return root;
}

/** Collapse single-child chains and emit nodes in preorder. */
export function pack(root: TrieNode): PackedPDT {
  const nodes: FlatNode[] = [];

  const visit = (start: TrieNode, edge: string) => {
    let label = edge;
    let cur = start;
    while (!cur.term && cur.children.size === 1) {
      const [[ch, next]] = [...cur.children.entries()];
      label += ch;
      cur = next;
    }
    const idx = nodes.length;
    nodes.push({ label, terminal: cur.term, subtree: 0 });
    for (const [ch, next] of cur.children) visit(next, ch);
    nodes[idx].subtree = nodes.length - idx - 1;
  };

  for (const [ch, next] of root.children) visit(next, ch);

  const labels: number[] = [];
  const labelLens: number[] = [];
  const terminal = new Uint8Array(Math.ceil(nodes.length / 8));
  for (const [i, n] of nodes.entries()) {
    const bytes = new TextEncoder().encode(n.label);
    writeVarint(labelLens, bytes.length);
    for (const b of bytes) labels.push(b);
    if (n.terminal) terminal[i >> 3] |= 1 << (i & 7);
  }

  const w = new BitWriter();
  const emit = (i: number) => {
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

export function serialize(p: PackedPDT): Uint8Array {
  const head: number[] = [];
  writeVarint(head, p.nodeCount);
  for (const l of p.labelLens) writeVarint(head, l);
  const out = new Uint8Array(head.length + p.labels.length + p.topology.length + p.terminal.length);
  out.set(Uint8Array.from(head), 0);
  out.set(p.labels, head.length);
  out.set(p.topology, head.length + p.labels.length);
  out.set(p.terminal, head.length + p.labels.length + p.topology.length);
  return out;
}
