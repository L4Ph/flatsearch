import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDevIndex } from "./dev-index.ts";
import { emitIndex, report, type PluginOptions } from "./emit.ts";

interface BuildDoneArgs {
  dir: URL;
}

interface ConfigSetupArgs {
  config: { outDir: URL };
}

interface DevServer {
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
  watcher: { on: (event: string, fn: (file: string) => void) => void };
  httpServer?: { once: (event: string, fn: () => void) => void; listening?: boolean } | null;
  resolvedUrls?: { local: string[] } | null;
  config: { server: { port?: number } };
}

interface ServerSetupArgs {
  server: DevServer;
  logger: { warn: (message: string) => void };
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
        let cache: Uint8Array | null = null;
        let pending: Promise<Uint8Array> | null = null;

        const baseUrl = (): string =>
          server.resolvedUrls?.local[0] ?? `http://localhost:${server.config.server.port ?? 4321}/`;

        const devIndex = opts.devIndex ?? "dist";
        if (devIndex === "dist" && !fs.existsSync(buildFile())) {
          logger.warn(
            `flatsearch: no index at ${buildFile()}. Dev search stays empty until you run \`astro build\` once (or set devIndex: "crawl").`,
          );
        }
        const build = async (): Promise<Uint8Array> => {
          try {
            const bytes = await buildDevIndex(baseUrl());
            cache = bytes;
            return bytes;
          } catch (cause) {
            // Crawling can fail (no pages yet, a page that hangs). A previous
            // production build is still a usable index, so prefer it to an
            // empty dialog.
            const file = buildFile();
            if (fs.existsSync(file)) {
              cache = fs.readFileSync(file);
              return cache;
            }
            throw cause;
          }
        };

        if (devIndex === "crawl") {
          // Rebuild in the background after a content edit, so the next search
          // usually finds a warm cache instead of paying for the crawl.
          const SOURCE = /\.(?:astro|md|mdx|markdown|ts|tsx|js|jsx|json|ya?ml)$/iu;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const refresh = (file: string): void => {
            if (!SOURCE.test(file)) return;
            cache = null;
            clearTimeout(timer);
            timer = setTimeout(warm, 500);
          };
          for (const event of ["add", "change", "unlink"]) server.watcher.on(event, refresh);
        }

        server.middlewares.use((req, res, next) => {
          const url = (req.url ?? "").split("?")[0];
          if (url !== "/flatsearch.index" && url !== "/flatsearch.index/") {
            next();
            return;
          }
          const send = (bytes: Uint8Array): void => {
            res.statusCode = 200;
            res.setHeader("content-type", "application/octet-stream");
            res.setHeader("cache-control", "no-store");
            res.end(bytes);
          };
          if (devIndex === "dist") {
            const file = buildFile();
            if (!fs.existsSync(file)) {
              res.statusCode = 404;
              res.end("flatsearch: no index yet; run `astro build` once to create it");
              return;
            }
            send(fs.readFileSync(file));
            return;
          }
          if (cache !== null) {
            send(cache);
            return;
          }
          pending ??= build().finally(() => {
            pending = null;
          });
          pending.then(send, (cause: unknown) => {
            res.statusCode = 500;
            res.end(`flatsearch: ${cause instanceof Error ? cause.message : String(cause)}`);
          });
        });

        // Warm the cache while the first page is loading.
        const warm = (): void => {
          pending ??= build().finally(() => {
            pending = null;
          });
          pending.catch(() => {});
        };
        if (server.httpServer?.listening === true) warm();
        else server.httpServer?.once("listening", warm);
      },
    },
  };
}

export default flatsearch;
