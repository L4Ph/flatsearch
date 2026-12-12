import { fileURLToPath } from "node:url";
import { n as report, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/astro.ts
/**
 * Astro integration. Astro emits HTML through Vite but its `astro:build:done`
 * hook hands you the final output directory, which is more reliable than
 * guessing at Vite's `closeBundle` ordering.
 *
 *   // astro.config.mjs
 *   import { tinypagefind } from 'tinypagefind/astro';
 *   export default { integrations: [tinypagefind()] };
 */
function tinypagefind(opts = {}) {
  return {
    name: "tinypagefind",
    hooks: {
      "astro:build:done": ({ dir }) => {
        report(emitIndex(fileURLToPath(dir), opts), opts.silent);
      },
    },
  };
}
export { tinypagefind as default, tinypagefind };

//# sourceMappingURL=astro.mjs.map
