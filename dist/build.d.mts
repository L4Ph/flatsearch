import { n as Reader } from "./format-cfb89e40.mjs";
/** One page of the site, as both the builder and the reader see it. */
interface Doc {
  url: string;
  title: string;
  lang: string;
  text: string;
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
 * Positions are never stored: the text ships instead, which is 38 KB cheaper
 * and lets the second pass compute proximity from the text itself
 * (docs/RESULTS.md sections 4-5).
 */
export declare function buildIndex(docs: Doc[]): BuildResult;
/** Convenience for tests: build, then open. */
export declare function buildAndOpen(docs: Doc[]): {
  reader: Reader;
  result: BuildResult;
};
export {};