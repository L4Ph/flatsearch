/**
 * Browser entry point. No node built-ins: the artifact is stored uncompressed
 * and the HTTP layer compresses it, so there is no decompressor here.
 */
import {
  a as bigramTokenizer,
  i as Tokenizer,
  n as Reader,
  o as icuTokenizer,
  r as openIndex,
  t as Flag,
} from "./format-25361bb2.mjs";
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
}
interface Search {
  search(query: string, opts?: SearchOptions): SearchResult[];
}
export declare function createSearch(reader: Reader, tokenizer?: Tokenizer): Search;
/**
 * Accepts either the raw artifact (the transport already decompressed it, e.g.
 * `Content-Encoding: br`) or a gzip file for hosts that do not compress.
 * Decompression is the platform's, so no decoder ships to the client.
 */
export declare function decodeArtifact(bytes: Uint8Array): Promise<Uint8Array>;
/** Fetch, decode and open an artifact. */
export declare function loadIndex(url: string, init?: RequestInit): Promise<Reader>;
export {
  Flag,
  type Reader,
  type Search,
  type SearchOptions,
  type SearchResult,
  type Tokenizer,
  bigramTokenizer,
  icuTokenizer,
  openIndex,
};
