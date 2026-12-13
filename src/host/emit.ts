import fs from "node:fs";
import path from "node:path";
import { buildIndex } from "../core/build.ts";
import { loadSite } from "./corpus.ts";

/** The artifact name. Fixed: the client and every adapter agree on it. */
/**
 * The artifact name. `.json` is deliberate: CDNs compress JSON by default and
 * skip application/octet-stream, and the payload is binary either way.
 */
export const INDEX_FILE = "flatsearch.index.json";

/**
 * Shared work for every bundler adapter: read the emitted HTML, build the
 * artifact, write it next to the site.
 */
export function emitIndex(outDir: string): {
  file: string;
  bytes: number;
  docs: number;
  terms: number;
  ms: number;
} {
  const started = performance.now();
  const docs = loadSite(outDir);
  if (docs.length === 0) throw new Error(`flatsearch: no HTML under ${outDir}`);
  const built = buildIndex(docs);
  const file = path.join(outDir, INDEX_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, built.bytes);
  return {
    file,
    bytes: built.bytes.length,
    docs: built.docCount,
    terms: built.termCount,
    ms: performance.now() - started,
  };
}

export function report(result: ReturnType<typeof emitIndex>) {
  const kb = (result.bytes / 1024).toFixed(1);
  console.log(
    `flatsearch: ${result.docs} pages, ${result.terms} terms -> ${result.file} (${kb} KB, ${result.ms.toFixed(0)} ms)`,
  );
}
