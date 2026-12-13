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
      }, res: ServerResponse, next: () => void) => void) => void;
    };
  };
}
interface ServerResponse {
  statusCode: number;
  setHeader: (name: string, value: string) => void;
  end: (body?: string | Buffer) => void;
}
/**
 * Astro integration.
 *
 * Production: `astro:build:done` hands you the final output directory, which is
 * more reliable than guessing at Vite's `closeBundle` ordering.
 *
 * Dev: there is no build to read, so the index from the last `astro build` is
 * served as-is. Search then works in `astro dev` without a second pipeline; the
 * data is as fresh as the last build.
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
    "astro:server:setup": ({ server }: ServerSetupArgs) => void;
  };
};
export { flatsearch as default };