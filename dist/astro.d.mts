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
 *   import { flatsearch } from 'flatsearch/astro';
 *   export default { integrations: [flatsearch()] };
 */
export declare function flatsearch(opts?: PluginOptions): {
  name: string;
  hooks: {
    "astro:build:done": ({ dir }: BuildDoneArgs) => void;
  };
};
export { flatsearch as default };