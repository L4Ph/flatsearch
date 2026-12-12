import { writeVarint } from "./varint.ts";
import { buildTrie, pack, serialize } from "./pdt-write.ts";
import { buildPostings, icuTokenizer, type Tokenizer } from "./postings.ts";
import { Flag, openIndex, type Reader } from "./format.ts";
import { writeIndex } from "./write.ts";
import type { Doc } from "./doc.ts";

export interface BuildOptions {
  /** Ship the document text inside the artifact. Default true. */
  text?: boolean;
  /** Ship exact positions (only useful when text is not shipped). */
  positions?: boolean;
  tokenizer?: Tokenizer;
}

export interface BuildResult {
  bytes: Uint8Array;
  stats: Record<string, number>;
  termCount: number;
  docCount: number;
  buildMs: number;
}

/**
 * Build the artifact.
 *
 * No positions by default: with the text on the client they cost 38 KB and buy
 * nothing measurable (RESULTS.md sections 8-10).
 */
export function buildIndex(docs: Doc[], opts: BuildOptions = {}): BuildResult {
  const started = performance.now();
  const tokenizer = opts.tokenizer ?? icuTokenizer({ dropParticles: true });
  const withText = opts.text ?? true;
  const withPositions = opts.positions ?? false;

  const P = buildPostings(docs, tokenizer);
  const terms = P.terms.map((t) => t.term);

  const dict = serialize(pack(buildTrie(terms)));

  const postings: number[] = [];
  const postingLen: number[] = [];
  for (const t of P.terms) {
    const ids = t.postings.map((p) => p.doc);
    const encoded: number[] = [];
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
export function buildAndOpen(
  docs: Doc[],
  opts: BuildOptions = {},
): { reader: Reader; result: BuildResult } {
  const result = buildIndex(docs, opts);
  return { reader: openIndex(result.bytes), result };
}
