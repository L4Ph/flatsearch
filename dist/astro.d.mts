import { t as PluginOptions } from "./emit-0cd15c8f.mjs";
interface BuildDoneArgs {
  dir: URL;
}
interface ConfigSetupArgs {
  config: {
    outDir: URL;
  };
}
interface DevServer {
  middlewares: {
    use: (fn: (req: {
      url?: string;
    }, res: {
      statusCode: number;
      setHeader: (name: string, value: string) => void;
      end: (body?: string | Uint8Array) => void;
    }, next: () => void) => void) => void;
  };
  watcher: {
    on: (event: string, fn: (file: string) => void) => void;
  };
  httpServer?: {
    once: (event: string, fn: () => void) => void;
    listening?: boolean;
  } | null;
  resolvedUrls?: {
    local: string[];
  } | null;
  config: {
    server: {
      port?: number;
    };
  };
}
interface ServerSetupArgs {
  server: DevServer;
  logger: {
    warn: (message: string) => void;
  };
}
/**
 * Astro integration.
 *
 * Production: `astro:build:done` hands you the final output directory, which is
 * more reliable than guessing at Vite's `closeBundle` ordering.
 *
 * Dev: `astro dev` renders pages on request and never writes them, so there is
 * no output to scan. The integration crawls its own dev server instead and
 * caches the artifact, invalidating it whenever a file changes. The first
 * search after a change pays for the crawl; the rest are instant.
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