import path from "node:path";
import { n as report, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/vite.ts
/**
 * Vite plugin. Runs after the bundle is written, reads the emitted HTML and
 * writes the index next to it.
 *
 *   // vite.config.ts
 *   import { tinypagefind } from 'tinypagefind/vite';
 *   export default { plugins: [tinypagefind()] };
 */
function tinypagefind(opts = {}) {
  let outDir = "dist";
  return {
    name: "tinypagefind",
    apply: "build",
    configResolved(config) {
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
export { tinypagefind as default, tinypagefind };

//# sourceMappingURL=vite.mjs.map
