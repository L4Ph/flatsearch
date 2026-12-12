import { t as PluginOptions } from "./emit-0cd15c8f.mjs";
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
export declare function tinypagefind(opts?: PluginOptions): {
  name: string;
  hooks: {
    "astro:build:done": ({ dir }: BuildDoneArgs) => void;
  };
};
export { tinypagefind as default };
