import { fileURLToPath } from "node:url";
import { emitIndex, report, type PluginOptions } from "./emit.ts";

interface BuildDoneArgs {
  dir: URL;
}

/**
 * Astro integration. Astro emits HTML through Vite but its `astro:build:done`
 * hook hands you the final output directory, which is more reliable than
 * guessing at Vite's `closeBundle` ordering.
 *
 *   // astro.config.mjs
 *   import { flatsearch } from 'flatsearch/astro';
 *   export default { integrations: [flatsearch()] };
 */
export function flatsearch(opts: PluginOptions = {}) {
  return {
    name: "flatsearch",
    hooks: {
      "astro:build:done": ({ dir }: BuildDoneArgs) => {
        report(emitIndex(fileURLToPath(dir), opts), opts.silent);
      },
    },
  };
}

export default flatsearch;
