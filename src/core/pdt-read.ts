import { BitReader } from "./bits.ts";
import { VarintReader } from "./varint.ts";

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

interface Parsed {
  nodeCount: number;
  labelOf(i: number): string;
  subtree: Int32Array;
  parent: Int32Array;
  termId: Int32Array;
  rankToNode: Int32Array;
}

interface Sections {
  nodeCount: number;
  labelLens: number[];
  labels: Uint8Array;
  topology: Uint8Array;
  terminal: Uint8Array;
}

function readSections(bytes: Uint8Array): Sections {
  const reader = new VarintReader(bytes);
  const nodeCount = reader.read();
  const labelLens: number[] = [];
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

function labelAccessor(
  labels: Uint8Array,
  labelLens: number[],
  nodeCount: number,
): (i: number) => string {
  const offsets = new Int32Array(nodeCount + 1);
  for (let i = 0; i < nodeCount; i++) offsets[i + 1] = offsets[i] + labelLens[i];
  const decoder = new TextDecoder();
  return (i) => decoder.decode(labels.subarray(offsets[i], offsets[i + 1]));
}

/** Balanced parentheses give both subtree extents and parent links in 2 bits/node. */
function parseTopology(
  topology: Uint8Array,
  nodeCount: number,
): { subtree: Int32Array; parent: Int32Array } {
  const subtree = new Int32Array(nodeCount).fill(-1);
  const parent = new Int32Array(nodeCount).fill(-1);
  const reader = new BitReader(topology);
  const stack: number[] = [];
  let next = 0;
  for (let bit = 0; bit < nodeCount * 2; bit++) {
    if (reader.readBit() === 1) {
      const node = next++;
      parent[node] = stack.length > 0 ? (stack.at(-1) ?? -1) : -1;
      stack.push(node);
    } else {
      const opening = stack.pop() ?? -1;
      if (opening >= 0) subtree[opening] = next - opening - 1;
    }
  }
  return { subtree, parent };
}

/** Terminals in preorder are the sorted terms, so rank == term id. */
function indexTerminals(
  terminal: Uint8Array,
  nodeCount: number,
): { termId: Int32Array; rankToNode: Int32Array } {
  const termId = new Int32Array(nodeCount).fill(-1);
  let termCount = 0;
  for (let i = 0; i < nodeCount; i++) if ((terminal[i >> 3] & (1 << (i & 7))) !== 0) termCount++;
  const rankToNode = new Int32Array(Math.max(1, termCount));
  let next = 0;
  for (let i = 0; i < nodeCount; i++) {
    if ((terminal[i >> 3] & (1 << (i & 7))) !== 0) {
      termId[i] = next;
      rankToNode[next] = i;
      next++;
    }
  }
  return { termId, rankToNode };
}

function parse(bytes: Uint8Array): Parsed {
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

interface Traversal {
  children: (node: number) => number[];
  descend: (key: string) => number | null;
  descendPrefix: (key: string) => number | null;
  termsUnder: (node: number) => number[];
}

function traversal(parsed: Parsed): Traversal {
  const children = (node: number): number[] => {
    const start = node < 0 ? 0 : node + 1;
    const last = node < 0 ? parsed.nodeCount - 1 : node + parsed.subtree[node];
    const out: number[] = [];
    for (let child = start; child <= last; child += 1 + parsed.subtree[child]) out.push(child);
    return out;
  };

  /** Exact descent: the key must consume whole labels. */
  const descend = (key: string): number | null => {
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
  const descendPrefix = (key: string): number | null => {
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

  const termsUnder = (node: number): number[] => {
    const out: number[] = [];
    const walk = (i: number) => {
      if (parsed.termId[i] >= 0) out.push(parsed.termId[i]);
      for (const child of children(i)) walk(child);
    };
    walk(node);
    return out;
  };

  return { children, descend, descendPrefix, termsUnder };
}

export function open(bytes: Uint8Array): OpenedPDT {
  const parsed = parse(bytes);
  const { descend, descendPrefix, termsUnder } = traversal(parsed);
  return {
    nodeCount: parsed.nodeCount,
    labelOf: (i) => parsed.labelOf(i),
    keyOf(node) {
      const parts: string[] = [];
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
