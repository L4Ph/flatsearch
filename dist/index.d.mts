/**
 * Browser entry point. No node built-ins: the artifact is stored uncompressed
 * and the HTTP layer compresses it, so there is no decompressor here.
 */
import { a as bigramTokenizer, i as Tokenizer, n as Reader, o as icuTokenizer, r as openIndex, t as Flag } from "./format-25361bb2.mjs";
import { a as SearchResult, i as SearchOptions, n as loadIndex, o as createSearch, r as Search, t as decodeArtifact } from "./runtime-4fdce966.mjs";
export { Flag, type Reader, type Search, type SearchOptions, type SearchResult, type Tokenizer, bigramTokenizer, createSearch, decodeArtifact, icuTokenizer, loadIndex, openIndex };