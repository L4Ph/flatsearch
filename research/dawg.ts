import { writeVarint, VarintReader } from "../src/core/bitio.ts";

/**
 * Path-compressed DAWG (minimal DFA with multi-character edge labels).
 *
 * A trie shares prefixes. Minimising it merges identical subtrees, which shares
 * suffixes too, but turns the tree into a DAG: a state can have many parents, so
 * parent/child can no longer be implied by ordering and transitions must be
 * stored explicitly. Path compression folds chains of single-out-edge states
 * into one labelled edge so the per-edge overhead is paid far fewer times.
 *
 * A DAWG cannot recover a term id from a state, because one terminal state is
 * shared by every word with that suffix. Callers need a perfect hash over the
 * term set to map a matched word back to its postings.
 */
export interface Dawg {
  /** edges[i] = outgoing edges of state i, sorted by label. */
  edges: Array<Array<{ label: string; target: number }>>;
  terminal: boolean[];
  start: number;
}

interface TrieNode {
  term: boolean;
  children: Map<string, TrieNode>;
}

export function buildDawg(terms: string[]): Dawg {
  // 1. trie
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

  // 2. minimise: merge structurally identical subtrees
  const canon = new Map<string, number>();
  const states: Array<{ term: boolean; kids: Array<[string, number]> }> = [];
  const minimise = (n: TrieNode): number => {
    const kids: Array<[string, number]> = [];
    for (const [ch, child] of n.children) kids.push([ch, minimise(child)]);
    kids.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const sig = (n.term ? "T|" : "") + kids.map(([c, id]) => `${c}:${id}`).join(",");
    let id = canon.get(sig);
    if (id === undefined) {
      id = states.length;
      states.push({ term: n.term, kids });
      canon.set(sig, id);
    }
    return id;
  };
  const start = minimise(root);

  // 3. path compression: absorb non-terminal states with a single outgoing edge
  const incoming: Array<Array<{ from: number; index: number }>> = states.map(() => []);
  states.forEach((s, i) => s.kids.forEach(([, t], index) => incoming[t].push({ from: i, index })));

  const removable = states.map((s, i) => i !== start && !s.term && s.kids.length === 1);
  const alive = states.map(() => true);
  for (let i = 0; i < states.length; i++) {
    if (!removable[i] || !alive[i]) continue;
    const [label, target] = states[i].kids[0];
    for (const inc of incoming[i]) {
      const edge = states[inc.from].kids[inc.index];
      states[inc.from].kids[inc.index] = [edge[0] + label, target];
      incoming[target].push({ from: inc.from, index: inc.index });
    }
    alive[i] = false;
  }

  // 4. compact to BFS order from the start so similar states sit together
  const order: number[] = [];
  const seen = new Set<number>();
  const queue = [start];
  seen.add(start);
  while (queue.length) {
    const s = queue.shift()!;
    order.push(s);
    for (const [, t] of states[s].kids) {
      if (!seen.has(t) && alive[t]) {
        seen.add(t);
        queue.push(t);
      }
    }
  }
  const renumber = new Map(order.map((s, i) => [s, i]));
  const edges = order.map((s) =>
    states[s].kids.map(([label, target]) => ({ label, target: renumber.get(target) ?? 0 })),
  );
  const terminal = order.map((s) => states[s].term);
  return { edges, terminal, start: 0 };
}

export function serialize(d: Dawg): Uint8Array {
  const out: number[] = [];
  writeVarint(out, d.edges.length);
  writeVarint(out, d.start);
  for (const list of d.edges) {
    writeVarint(out, list.length);
    let prev = 0;
    for (const e of [...list].sort((a, b) => a.target - b.target)) {
      const label = Buffer.from(e.label);
      writeVarint(out, label.length);
      for (const b of label) out.push(b);
      writeVarint(out, e.target - prev);
      prev = e.target;
    }
  }
  const bmp = new Uint8Array(Math.ceil(d.edges.length / 8));
  d.terminal.forEach((t, i) => {
    if (t) bmp[i >> 3] |= 1 << (i & 7);
  });
  return new Uint8Array(Buffer.concat([Buffer.from(out), Buffer.from(bmp)]));
}

export interface OpenedDawg {
  nodeCount: number;
  has(term: string): boolean;
  /** Collects every word in the set that starts with `prefix` (bounded by `limit`). */
  completions(prefix: string, limit?: number): string[];
}

export function open(bytes: Uint8Array): OpenedDawg {
  const r = new VarintReader(bytes);
  const nodeCount = r.read();
  const start = r.read();
  const edges: Array<Array<{ label: string; target: number }>> = [];
  for (let i = 0; i < nodeCount; i++) {
    const n = r.read();
    const list: Array<{ label: string; target: number }> = [];
    let prev = 0;
    for (let j = 0; j < n; j++) {
      const len = r.read();
      const labelStart = r.offset;
      const labelBytes = bytes.subarray(labelStart, labelStart + len);
      r.seek(labelStart + len);
      const target = prev + r.read();
      prev = target;
      list.push({ label: new TextDecoder().decode(labelBytes), target });
    }
    edges.push(list);
  }
  const bmpStart = r.offset;
  const terminal = (i: number) => (bytes[bmpStart + (i >> 3)] & (1 << (i & 7))) !== 0;

  const descend = (key: string) => {
    let state = start;
    let pos = 0;
    while (pos < key.length) {
      let hit = -1;
      for (const e of edges[state]) {
        if (key.startsWith(e.label, pos)) {
          hit = e.target;
          pos += e.label.length;
          break;
        }
      }
      if (hit < 0) {
        // the key may end inside a label
        for (const e of edges[state])
          if (e.label.startsWith(key.slice(pos))) return { state: e.target, done: true };
        return null;
      }
      state = hit;
    }
    return { state, done: false };
  };

  return {
    nodeCount,
    has(term) {
      const hit = descend(term);
      return !!hit && hit.done === false && terminal(hit.state);
    },
    completions(prefix, limit = 64) {
      const hit = descend(prefix);
      if (!hit) return [];
      const out: string[] = [];
      const walk = (state: number, acc: string) => {
        if (out.length >= limit) return;
        if (terminal(state)) out.push(acc);
        for (const e of edges[state]) {
          if (out.length >= limit) return;
          walk(e.target, acc + e.label);
        }
      };
      walk(hit.state, prefix);
      return out;
    },
  };
}
