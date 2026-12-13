import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { n as buildIndex } from "./build-5dab3290.mjs";
import { n as report, r as htmlToDoc, t as emitIndex } from "./emit-5271a61a.mjs";
// src/host/dev-index.ts
/** Files that are never pages, even if something links to them. */
const ASSET = /\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|mjs|json|xml|txt|map|woff2?|ttf|otf|zip|pdf|mp4|webm)$/iu;
const SKIP = [
	"/pagefind/",
	"/_astro/",
	"/_image",
	"/@vite/",
	"/@id/",
	"/@fs/"
];
/** Every same-origin page link in a rendered document. */
function extractLinks(html, base) {
	const origin = new URL(base).origin;
	const out = [];
	for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/giu)) {
		const raw = match[1];
		if (raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("tel:")) continue;
		let url;
		try {
			url = new URL(raw, base);
		} catch {
			continue;
		}
		if (url.origin !== origin) continue;
		if (ASSET.test(url.pathname)) continue;
		if (SKIP.some((prefix) => url.pathname.startsWith(prefix))) continue;
		out.push(url.pathname + url.search);
	}
	return out;
}
/**
* Build documents by walking the running dev server.
*
* `astro dev` renders pages on request and never writes them, so the emitted
* HTML a production build would scan does not exist. The integration crawls its
* own server instead: same HTML, same extraction, and the index tracks whatever
* the dev server currently renders.
*/
async function crawlSite(base, opts = {}) {
	const maxPages = opts.maxPages ?? 2e3;
	const concurrency = opts.concurrency ?? 8;
	const seen = /* @__PURE__ */ new Set(["/"]);
	const docs = [];
	const fetchPage = async (path) => {
		try {
			const res = await fetch(new URL(path, base), { headers: { accept: "text/html" } });
			if (!res.ok) return null;
			if (!(res.headers.get("content-type") ?? "").includes("text/html")) return null;
			return {
				path,
				html: await res.text()
			};
		} catch {
			return null;
		}
	};
	const drain = async (queue) => {
		if (queue.length === 0 || docs.length >= maxPages) return;
		const batch = queue.splice(0, concurrency);
		const pages = await Promise.all(batch.map((path) => fetchPage(path)));
		for (const page of pages) {
			if (page === null) continue;
			const doc = htmlToDoc(page.path, page.html);
			if (doc.text.length > 0) docs.push(doc);
			for (const link of extractLinks(page.html, base)) {
				if (seen.has(link)) continue;
				seen.add(link);
				queue.push(link);
			}
		}
		await drain(queue);
	};
	await drain(["/"]);
	return docs;
}
/** Crawl the dev server and return the artifact bytes. */
async function buildDevIndex(base, opts = {}) {
	const docs = await crawlSite(base, opts);
	if (docs.length === 0) throw new Error("flatsearch: the dev server returned no HTML pages");
	return buildIndex(docs).bytes;
}
// src/host/astro.ts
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
				let cache = null;
				let pending = null;
				const baseUrl = () => server.resolvedUrls?.local[0] ?? `http://localhost:${server.config.server.port ?? 4321}/`;
				const devIndex = opts.devIndex ?? "dist";
				if (devIndex === "dist" && !fs.existsSync(buildFile())) logger.warn(`flatsearch: no index at ${buildFile()}. Dev search stays empty until you run \`astro build\` once (or set devIndex: "crawl").`);
				const build = async () => {
					try {
						const bytes = await buildDevIndex(baseUrl());
						cache = bytes;
						return bytes;
					} catch (cause) {
						const file = buildFile();
						if (fs.existsSync(file)) {
							cache = fs.readFileSync(file);
							return cache;
						}
						throw cause;
					}
				};
				if (devIndex === "crawl") {
					const SOURCE = /\.(?:astro|md|mdx|markdown|ts|tsx|js|jsx|json|ya?ml)$/iu;
					let timer;
					const refresh = (file) => {
						if (!SOURCE.test(file)) return;
						cache = null;
						clearTimeout(timer);
						timer = setTimeout(warm, 500);
					};
					for (const event of [
						"add",
						"change",
						"unlink"
					]) server.watcher.on(event, refresh);
				}
				server.middlewares.use((req, res, next) => {
					const url = (req.url ?? "").split("?")[0];
					if (url !== "/flatsearch.index" && url !== "/flatsearch.index/") {
						next();
						return;
					}
					const send = (bytes) => {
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
					pending.then(send, (cause) => {
						res.statusCode = 500;
						res.end(`flatsearch: ${cause instanceof Error ? cause.message : String(cause)}`);
					});
				});
				const warm = () => {
					pending ??= build().finally(() => {
						pending = null;
					});
					pending.catch(() => {});
				};
				if (server.httpServer?.listening === true) warm();
				else server.httpServer?.once("listening", warm);
			}
		}
	};
}
export { flatsearch as default, flatsearch };

//# sourceMappingURL=astro.mjs.map