import { i as Tokenizer, n as Reader } from "./format-25361bb2.mjs";
/** One page of the site, as both the builder and the reader see it. */
interface Doc {
  url: string;
  title: string;
  lang: string;
  text: string;
}
interface BuildOptions {
  /** Ship the document text inside the artifact. Default true. */
  text?: boolean;
  tokenizer?: Tokenizer;
}
interface BuildResult {
  bytes: Uint8Array;
  stats: Record<string, number>;
  termCount: number;
  docCount: number;
  buildMs: number;
}
/**
 * Build the artifact.
 *
 * Positions are never stored: the text ships instead, which is 38 KB cheaper
 * and lets the second pass compute proximity from the text itself
 * (docs/RESULTS.md sections 4-5).
 */
declare function buildIndex(docs: Doc[], opts?: BuildOptions): BuildResult;
/** Convenience for tests: build, then open. */
declare function buildAndOpen(docs: Doc[], opts?: BuildOptions): {
  reader: Reader;
  result: BuildResult;
};
export { buildIndex as i, BuildResult as n, buildAndOpen as r, BuildOptions as t };