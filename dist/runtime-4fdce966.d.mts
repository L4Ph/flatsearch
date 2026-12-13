import { i as Tokenizer, n as Reader } from "./format-25361bb2.mjs";
interface SearchResult {
  url: string;
  title: string;
  lang: string;
  score: number;
  excerpt: string;
}
interface SearchOptions {
  limit?: number;
  /** Re-rank the top candidates with proximity. Needs the text in the artifact. */
  proximity?: boolean;
  /** How many candidates to re-rank with tf + proximity. */
  rerankDepth?: number;
  /**
   * Keep documents whose `<html lang>` matches. A bare language matches its
   * regional variants ("en" also matches "en-US").
   */
  lang?: string | string[];
}
interface Search {
  search(query: string, opts?: SearchOptions): SearchResult[];
}
declare function createSearch(reader: Reader, tokenizer?: Tokenizer): Search;
/**
 * Accepts either the raw artifact (the transport already decompressed it, e.g.
 * `Content-Encoding: br`) or a gzip file for hosts that do not compress.
 * Decompression is the platform's, so no decoder ships to the client.
 */
declare function decodeArtifact(bytes: Uint8Array): Promise<Uint8Array>;
/** Fetch, decode and open an artifact. */
declare function loadIndex(url: string, init?: RequestInit): Promise<Reader>;
export { SearchResult as a, SearchOptions as i, loadIndex as n, createSearch as o, Search as r, decodeArtifact as t };