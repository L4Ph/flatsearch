import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { emitIndex, report, type PluginOptions } from "./emit.ts";

interface BuildDoneArgs {
  dir: URL;
}

interface ConfigSetupArgs {
  config: { outDir: URL };
}

interface ServerSetupArgs {
  server: {
    middlewares: {
      use: (fn: (req: { url?: string }, res: ServerResponse, next: () => void) => void) => void;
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
export function flatsearch(opts: PluginOptions = {}) {
  let outDir: URL | undefined;

  const indexPath = (): string =>
    path.join(
      fileURLToPath(outDir ?? new URL("dist", import.meta.url)),
      opts.outFile ?? "flatsearch.index",
    );

  return {
    name: "flatsearch",
    hooks: {
      "astro:config:setup": ({ config }: ConfigSetupArgs) => {
        outDir = config.outDir;
      },
      "astro:build:done": ({ dir }: BuildDoneArgs) => {
        outDir = dir;
        report(emitIndex(fileURLToPath(dir), opts), opts.silent);
      },
      "astro:server:setup": ({ server }: ServerSetupArgs) => {
        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? "").split("?")[0];
          if (url !== "/flatsearch.index" && url !== "/flatsearch.index/") {
            next();
            return;
          }
          const file = indexPath();
          if (!fs.existsSync(file)) {
            res.statusCode = 404;
            res.end(
              "flatsearch: no index yet; run `astro build` once to create dist/flatsearch.index",
            );
            return;
          }
          res.setHeader("content-type", "application/octet-stream");
          res.end(fs.readFileSync(file));
        });
      },
    },
  };
}

export default flatsearch;
