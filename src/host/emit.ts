import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { buildIndex, type BuildOptions } from "../core/build.ts";
import { loadSite } from "./corpus.ts";

export interface PluginOptions extends BuildOptions {
  /** File name inside the output directory. */
  outFile?: string;
  /** Log what was written. */
  silent?: boolean;
  /** Also write `<file>.gz` for hosts that do not compress responses. */
  pregzip?: boolean;
}

/**
 * Shared work for every bundler adapter: read the emitted HTML, build the
 * artifact, write it next to the site.
 */
export function emitIndex(
  outDir: string,
  opts: PluginOptions = {},
): { file: string; bytes: number; docs: number; terms: number; ms: number } {
  const started = performance.now();
  const docs = loadSite(outDir);
  if (docs.length === 0) throw new Error(`tinypagefind: no HTML under ${outDir}`);
  const built = buildIndex(docs, opts);
  const file = path.join(outDir, opts.outFile ?? "tinypagefind.index");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, built.bytes);
  if (opts.pregzip === true)
    fs.writeFileSync(`${file}.gz`, zlib.gzipSync(built.bytes, { level: 9 }));
  return {
    file,
    bytes: built.bytes.length,
    docs: built.docCount,
    terms: built.termCount,
    ms: performance.now() - started,
  };
}

export function report(result: ReturnType<typeof emitIndex>, silent?: boolean) {
  if (silent === true) return;
  const kb = (result.bytes / 1024).toFixed(1);
  console.log(
    `tinypagefind: ${result.docs} pages, ${result.terms} terms -> ${result.file} (${kb} KB, ${result.ms.toFixed(0)} ms)`,
  );
}
