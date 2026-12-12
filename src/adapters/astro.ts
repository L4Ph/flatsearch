import { fileURLToPath } from "node:url";
import { emitIndex, report, type PluginOptions } from "../node/emit.ts";

interface BuildDoneArgs {
  dir: URL;
}

/**
 * Astro integration. Astro emits HTML through Vite but its `astro:build:done`
 * hook hands you the final output directory, which is more reliable than
 * guessing at Vite's `closeBundle` ordering.
 *
 *   // astro.config.mjs
 *   import { tinypagefind } from 'tinypagefind/astro';
 *   export default { integrations: [tinypagefind()] };
 */
export function tinypagefind(opts: PluginOptions = {}) {
  return {
    name: "tinypagefind",
    hooks: {
      "astro:build:done": async ({ dir }: BuildDoneArgs) => {
        report(emitIndex(fileURLToPath(dir), opts), opts.silent);
      },
    },
  };
}

export default tinypagefind;
