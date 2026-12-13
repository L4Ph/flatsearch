/**
 * Browser entry point. No node built-ins: the artifact is stored uncompressed
 * and the HTTP layer compresses it, so there is no decompressor here.
 */
import { n as Reader, r as openIndex, t as Flag } from "./format-cfb89e40.mjs";
import { a as SearchResult, c as bigramTokenizer, i as SearchOptions, l as icuTokenizer, n as loadIndex, o as createSearch, r as Search, s as Tokenizer, t as decodeArtifact } from "./runtime-ee3c85ff.mjs";
export { Flag, type Reader, type Search, type SearchOptions, type SearchResult, type Tokenizer, bigramTokenizer, createSearch, decodeArtifact, icuTokenizer, loadIndex, openIndex };