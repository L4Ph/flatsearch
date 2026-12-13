/**
 * Browser entry point. No node built-ins: the artifact is stored uncompressed
 * and the HTTP layer compresses it, so there is no decompressor here.
 */
import { n as Reader, r as openIndex, t as Flag } from "./format-cfb89e40.mjs";
import { a as SearchResult, i as SearchOptions, n as loadIndex, o as createSearch, r as Search, t as decodeArtifact } from "./runtime-4fdce966.mjs";
export { Flag, type Reader, type Search, type SearchOptions, type SearchResult, createSearch, decodeArtifact, loadIndex, openIndex };