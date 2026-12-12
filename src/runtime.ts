/**
 * Browser entry point. No node built-ins: the artifact is stored uncompressed
 * and the HTTP layer compresses it, so there is no decompressor here.
 */
export { openIndex, Flag, type Reader } from "./core/format.ts";
export { createSearch, type Search, type SearchResult, type SearchOptions } from "./core/search.ts";
export { icuTokenizer, bigramTokenizer, type Tokenizer } from "./core/postings.ts";

import { openIndex, type Reader } from "./core/format.ts";

const isGzip = (bytes: Uint8Array) => bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;

/**
 * Accepts either the raw artifact (the transport already decompressed it, e.g.
 * `Content-Encoding: br`) or a gzip file for hosts that do not compress.
 * Decompression is the platform's, so no decoder ships to the client.
 */
export async function decodeArtifact(bytes: Uint8Array): Promise<Uint8Array> {
  if (!isGzip(bytes)) return bytes;
  if (typeof DecompressionStream === "undefined") {
    throw new TypeError("tinypagefind: gzip artifact but DecompressionStream is unavailable");
  }
  const stream = new Blob([bytes.slice().buffer])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Fetch, decode and open an artifact. */
export async function loadIndex(url: string, init?: RequestInit): Promise<Reader> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`tinypagefind: ${res.status} ${res.statusText} for ${url}`);
  return openIndex(await decodeArtifact(new Uint8Array(await res.arrayBuffer())));
}
