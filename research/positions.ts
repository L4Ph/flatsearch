import { BitReader, BitWriter } from "../src/core/bits.ts";
import { writeVarint, VarintReader } from "../src/core/varint.ts";
import { RangeEncoder, RangeDecoder } from "./rangecoder.ts";

/**
 * Position lists, one group per (term, document).
 *
 * Positions inside a document are roughly uniform, so the gaps are roughly
 * geometric with mean L/(k+1). A Golomb-Rice code with b = floor(log2(L/(k+1)))
 * is close to optimal for that shape, and b is derived from (L, k) so it costs
 * no bits. The first position is uniform over [0, L) and gets a fixed width.
 *
 * Counts (`k`) go in a separate varint stream because they are not geometric.
 */
export interface PositionGroups {
  /** 1-based positions, ascending. */
  positions: number[];
  /** Token count of the document. */
  length: number;
}

function riceParam(length: number, k: number): number {
  if (k <= 0) return 0;
  const mean = Math.max(1, length / (k + 1));
  return Math.max(0, Math.floor(Math.log2(mean)));
}

function writeRice(w: BitWriter, value: number, b: number) {
  const q = value >>> b;
  for (let i = 0; i < q; i++) w.writeBit(1);
  w.writeBit(0);
  if (b > 0) w.writeBits(value & ((1 << b) - 1), b);
}

function readRice(r: BitReader, b: number): number {
  let q = 0;
  while (r.readBit() === 1) q++;
  const low = b > 0 ? r.readBits(b) : 0;
  return q * (1 << b) + low;
}

export function encodePositions(groups: PositionGroups[]): {
  counts: Uint8Array;
  bits: Uint8Array;
} {
  const counts: number[] = [];
  const w = new BitWriter();
  for (const g of groups) {
    const k = g.positions.length;
    writeVarint(counts, k);
    if (k === 0) continue;
    // The first occurrence is the minimum of k uniform points, so it is skewed
    // toward 0 with mean L/(k+1) — the same shape (and parameter) as a gap.
    // Fixed width would waste log2(k+1) bits per group.
    const b = riceParam(g.length, k);
    writeRice(w, g.positions[0] - 1, b);
    for (let i = 1; i < k; i++) writeRice(w, g.positions[i] - g.positions[i - 1] - 1, b);
  }
  return { counts: Uint8Array.from(counts), bits: w.finish() };
}

export function decodePositions(
  counts: Uint8Array,
  bits: Uint8Array,
  lengths: number[],
  /** Document id of each group, in the order they were encoded. */
  groupDocs: number[],
): number[][] {
  const cr = new VarintReader(counts);
  const br = new BitReader(bits);
  const out: number[][] = [];
  for (const doc of groupDocs) {
    const k = cr.read();
    const length = lengths[doc];
    if (k === 0) {
      out.push([]);
      continue;
    }
    const b = riceParam(length, k);
    const first = readRice(br, b) + 1;
    const positions = [first];
    let prev = first;
    for (let i = 1; i < k; i++) {
      prev = prev + readRice(br, b) + 1;
      positions.push(prev);
    }
    out.push(positions);
  }
  return out;
}

/**
 * Enumerative variant: walk the document's slots and arithmetic-code the
 * binary decision "does this slot hold the next occurrence?" with
 * P = remaining points / remaining slots. The total cost telescopes to
 * log2 C(L, k), which is the information-theoretic minimum for a k-subset,
 * with no per-element rounding.
 */
export function encodePositionsEnum(groups: PositionGroups[]): {
  counts: Uint8Array;
  bits: Uint8Array;
} {
  const counts: number[] = [];
  const enc = new RangeEncoder();
  for (const g of groups) {
    const k = g.positions.length;
    writeVarint(counts, k);
    if (k === 0) continue;
    const L = g.length;
    let placed = 0;
    for (let i = 0; i < L && placed < k; i++) {
      const remainingSlots = L - i;
      const remainingPoints = k - placed;
      const noCount = remainingSlots - remainingPoints;
      if (noCount === 0) break; // every remaining slot holds a point
      if (g.positions[placed] === i + 1) {
        enc.encode(noCount, remainingPoints, remainingSlots);
        placed++;
      } else {
        enc.encode(0, noCount, remainingSlots);
      }
    }
  }
  return { counts: Uint8Array.from(counts), bits: enc.finish() };
}

export function decodePositionsEnum(
  counts: Uint8Array,
  bits: Uint8Array,
  lengths: number[],
  /** Document id of each group, in the order they were encoded. */
  groupDocs: number[],
): number[][] {
  const cr = new VarintReader(counts);
  const dec = new RangeDecoder(bits);
  const out: number[][] = [];
  for (const doc of groupDocs) {
    const k = cr.read();
    const L = lengths[doc];
    const positions: number[] = [];
    let placed = 0;
    for (let i = 0; i < L && placed < k; i++) {
      const remainingSlots = L - i;
      const remainingPoints = k - placed;
      const noCount = remainingSlots - remainingPoints;
      if (noCount === 0) {
        for (let j = i; j < L; j++) positions.push(j + 1);
        break;
      }
      const sym = dec.peek(remainingSlots);
      if (sym < noCount) {
        dec.update(0, noCount);
      } else {
        dec.update(noCount, remainingPoints);
        positions.push(i + 1);
        placed++;
      }
    }
    out.push(positions);
  }
  return out;
}
