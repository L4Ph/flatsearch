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
      use: (
        fn: (
          req: { url?: string },
          res: {
            statusCode: number;
            setHeader: (name: string, value: string) => void;
            end: (body?: string | Uint8Array) => void;
          },
          next: () => void,
        ) => void,
      ) => void;
    };
  };
  logger: { warn: (message: string) => void };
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
export function flatsearch(opts: PluginOptions = {}) {
  let outDir: URL | undefined;

  const buildFile = (): string =>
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
      "astro:server:setup": ({ server, logger }: ServerSetupArgs) => {
        const file = buildFile();
        if (!fs.existsSync(file)) {
          logger.warn(
            `flatsearch: no index at ${file}. Dev search stays empty until you run \`astro build\` once.`,
          );
        }
        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? "").split("?")[0];
          if (url !== "/flatsearch.index" && url !== "/flatsearch.index/") {
            next();
            return;
          }
          if (!fs.existsSync(file)) {
            res.statusCode = 404;
            res.end("flatsearch: no index yet; run `astro build` once to create it");
            return;
          }
          res.statusCode = 200;
          res.setHeader("content-type", "application/octet-stream");
          res.setHeader("cache-control", "no-store");
          res.end(fs.readFileSync(file));
        });
      },
    },
  };
}

export default flatsearch;
