import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { n as report, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/astro.ts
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
function flatsearch(opts = {}) {
	let outDir;
	const buildFile = () => path.join(fileURLToPath(outDir ?? new URL("dist", import.meta.url)), opts.outFile ?? "flatsearch.index");
	return {
		name: "flatsearch",
		hooks: {
			"astro:config:setup": ({ config }) => {
				outDir = config.outDir;
			},
			"astro:build:done": ({ dir }) => {
				outDir = dir;
				report(emitIndex(fileURLToPath(dir), opts), opts.silent);
			},
			"astro:server:setup": ({ server, logger }) => {
				const file = buildFile();
				if (!fs.existsSync(file)) logger.warn(`flatsearch: no index at ${file}. Dev search stays empty until you run \`astro build\` once.`);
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
			}
		}
	};
}
export { flatsearch as default, flatsearch };

//# sourceMappingURL=astro.mjs.map