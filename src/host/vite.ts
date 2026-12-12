import path from "node:path";
import { emitIndex, report, type PluginOptions } from "./emit.ts";

interface ResolvedConfig {
  root: string;
  build: { outDir: string };
  logLevel?: string;
}

/**
 * Vite plugin. Runs after the bundle is written, reads the emitted HTML and
 * writes the index next to it.
 *
 *   // vite.config.ts
 *   import { flatsearch } from 'flatsearch/vite';
 *   export default { plugins: [flatsearch()] };
 */
export function flatsearch(opts: PluginOptions = {}) {
  let outDir = "dist";
  return {
    name: "flatsearch",
    apply: "build" as const,
    configResolved(config: ResolvedConfig) {
      outDir = path.isAbsolute(config.build.outDir)
        ? config.build.outDir
        : path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      try {
        report(emitIndex(outDir, opts), opts.silent);
      } catch (err) {
        if (opts.silent === true) return;
        throw err;
      }
    },
  };
}

export default flatsearch;
