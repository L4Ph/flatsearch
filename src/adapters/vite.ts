import path from "node:path";
import { emitIndex, report, type PluginOptions } from "../node/emit.ts";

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
 *   import { tinypagefind } from 'tinypagefind/vite';
 *   export default { plugins: [tinypagefind()] };
 */
export function tinypagefind(opts: PluginOptions = {}) {
  let outDir = "dist";
  return {
    name: "tinypagefind",
    apply: "build" as const,
    configResolved(config: ResolvedConfig) {
      outDir = path.isAbsolute(config.build.outDir)
        ? config.build.outDir
        : path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      try {
        report(emitIndex(outDir, opts), opts.silent);
      } catch (err) {
        if (opts.silent) return;
        throw err;
      }
    },
  };
}

export default tinypagefind;
