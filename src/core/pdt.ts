import { BitReader, BitWriter, writeVarint, VarintReader } from "./bitio.ts";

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

export interface OpenedPDT {
  nodeCount: number;
  lookup(key: string): number | null;
  prefix(prefix: string): number[];
  labelOf(i: number): string;
  /** Rebuilds the full term string that ends at `node`. */
  keyOf(node: number): string;
  /** Node index for a term rank, the inverse of `keyOf`. */
  nodeOfTerm(id: number): number;
}

export function open(bytes: Uint8Array): OpenedPDT {
  const r = new VarintReader(bytes);
  const nodeCount = r.read();
  const labelLens: number[] = [];
  for (let i = 0; i < nodeCount; i++) labelLens.push(r.read());
  const labelStart = r.offset;
  const totalLabels = labelLens.reduce((a, b) => a + b, 0);
  const labels = bytes.subarray(labelStart, labelStart + totalLabels);
  const topologyLen = Math.ceil((nodeCount * 2) / 8);
  const topology = bytes.subarray(labelStart + totalLabels, labelStart + totalLabels + topologyLen);
  const bmpLen = Math.ceil(nodeCount / 8);
  const terminal = bytes.subarray(
    labelStart + totalLabels + topologyLen,
    labelStart + totalLabels + topologyLen + bmpLen,
  );

  const offsets = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) offsets[i + 1] = offsets[i] + labelLens[i];
  const decoder = new TextDecoder();

  const labelOf = (i: number) => decoder.decode(labels.subarray(offsets[i], offsets[i + 1]));

  const subtree = new Int32Array(nodeCount).fill(-1);
  {
    const br = new BitReader(topology);
    const stack: number[] = [];
    let next = 0;
    for (let b = 0; b < nodeCount * 2; b++) {
      if (br.readBit() === 1) {
        stack.push(next++);
      } else {
        const open = stack.pop()!;
        subtree[open] = next - open - 1;
      }
    }
  }

  const termId = new Int32Array(nodeCount).fill(-1);
  let termCount = 0;
  for (let i = 0; i < nodeCount; i++) if (terminal[i >> 3] & (1 << (i & 7))) termCount++;
  const rankToNode = new Int32Array(Math.max(1, termCount));
  {
    let next = 0;
    for (let i = 0; i < nodeCount; i++) {
      if (terminal[i >> 3] & (1 << (i & 7))) {
        termId[i] = next;
        rankToNode[next] = i;
        next++;
      }
    }
  }

  // Parent links are rebuilt from the topology so a node's key can be spelled.
  const parent = new Int32Array(nodeCount).fill(-1);
  {
    let next = 0;
    const stack: number[] = [];
    const br2 = new BitReader(topology);
    for (let b = 0; b < nodeCount * 2; b++) {
      if (br2.readBit() === 1) {
        const node = next++;
        parent[node] = stack.length ? stack[stack.length - 1] : -1;
        stack.push(node);
      } else {
        stack.pop();
      }
    }
  }

  const children = (node: number) => {
    const start = node < 0 ? 0 : node + 1;
    const last = node < 0 ? nodeCount - 1 : node + subtree[node];
    const out: number[] = [];
    for (let c = start; c <= last; c += 1 + subtree[c]) out.push(c);
    return out;
  };

  /** Exact descent: the key must consume whole labels. */
  const descend = (key: string) => {
    let pos = 0;
    let node = -1;
    while (pos < key.length) {
      let hit = -1;
      for (const c of children(node)) {
        const label = labelOf(c);
        if (key.startsWith(label, pos)) {
          hit = c;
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
  const descendPrefix = (key: string) => {
    let pos = 0;
    let node = -1;
    let exact = true;
    while (pos < key.length) {
      let hit = -1;
      for (const c of children(node)) {
        const label = labelOf(c);
        if (key.startsWith(label, pos)) {
          hit = c;
          pos += label.length;
          break;
        }
        if (label.startsWith(key.slice(pos))) {
          // key ends inside this label: every term below shares the prefix
          return c;
        }
      }
      if (hit < 0) return null;
      node = hit;
      exact = pos >= key.length;
    }
    void exact;
    return node;
  };

  return {
    nodeCount,
    labelOf,
    keyOf(node) {
      const parts: string[] = [];
      for (let n = node; n >= 0; n = parent[n]) parts.push(labelOf(n));
      return parts.reverse().join("");
    },
    nodeOfTerm(id) {
      return rankToNode[id] ?? -1;
    },
    lookup(key) {
      const node = descend(key);
      return node === null || node < 0 ? null : termId[node] >= 0 ? termId[node] : null;
    },
    prefix(prefix) {
      const node = descendPrefix(prefix);
      if (node === null || node < 0) return [];
      const out: number[] = [];
      const walk = (i: number) => {
        if (termId[i] >= 0) out.push(termId[i]);
        for (const c of children(i)) walk(c);
      };
      walk(node);
      return out.sort((a, b) => a - b);
    },
  };
}
