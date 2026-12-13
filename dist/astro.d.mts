import { t as PluginOptions } from "./emit-0cd15c8f.mjs";
interface BuildDoneArgs {
  dir: URL;
}
interface ConfigSetupArgs {
  config: {
    outDir: URL;
  };
}
interface ServerSetupArgs {
  server: {
    middlewares: {
      use: (fn: (req: {
        url?: string;
      }, res: {
        statusCode: number;
        setHeader: (name: string, value: string) => void;
        end: (body?: string | Uint8Array) => void;
      }, next: () => void) => void) => void;
    };
  };
  logger: {
    warn: (message: string) => void;
  };
}
/**
 * Astro integration.
 *
 * Production: `astro:build:done` gives the final output directory, so the index
 * is built from the emitted HTML.
 *
 * Dev: `astro dev` renders on demand and writes no HTML, so there is nothing to
 * index. It serves the artifact from the last build instead, and says so when
 * that file is missing. Pagefind's integration makes the same trade.
 *
 *   // astro.config.mjs
 *   import { flatsearch } from 'flatsearch/astro';
 *   export default { integrations: [flatsearch()] };
 */
export declare function flatsearch(opts?: PluginOptions): {
  name: string;
  hooks: {
    "astro:config:setup": ({ config }: ConfigSetupArgs) => void;
    "astro:build:done": ({ dir }: BuildDoneArgs) => void;
    "astro:server:setup": ({ server, logger }: ServerSetupArgs) => void;
  };
};
export { flatsearch as default };