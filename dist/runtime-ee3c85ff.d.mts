import { n as Reader } from "./format-cfb89e40.mjs";
interface Tokenizer {
  id: string;
  tokenize(text: string): string[];
}
/** ICU word segmentation. Requires full-icu (Node ships it since 13). */
declare function icuTokenizer(opts?: {
  dropParticles?: boolean;
}): Tokenizer;
declare function bigramTokenizer(): Tokenizer;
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
export { SearchResult as a, bigramTokenizer as c, SearchOptions as i, icuTokenizer as l, loadIndex as n, createSearch as o, Search as r, Tokenizer as s, decodeArtifact as t };