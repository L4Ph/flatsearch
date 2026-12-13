import fs from "node:fs";
import path from "node:path";
import { n as buildIndex } from "./build-5dab3290.mjs";
// src/host/corpus.ts
const ENTITIES = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: "\"",
	apos: "'",
	nbsp: " "
};
function htmlToText(html) {
	return html.replaceAll(/<([a-z][a-z\d]*)\b[^>]*\bdata-(?:flatsearch|pagefind)-ignore\b[^>]*>[\s\S]*?<\/\1>/giu, " ").replaceAll(/<(script|style|nav|aside|footer|form|template)[\s\S]*?<\/\1>/giu, " ").replaceAll(/<[^>]+>/gu, " ").replaceAll(/&(#x?[0-9a-f]+|[a-z]+);/giu, (match, entity) => {
		if (entity.startsWith("#")) {
			const code = entity[1] === "x" || entity[1] === "X" ? Number(`0x${entity.slice(2)}`) : Number(entity.slice(1));
			return Number.isFinite(code) ? String.fromCodePoint(code) : match;
		}
		return ENTITIES[entity] ?? " ";
	}).replaceAll(/[\s\u3000]+/gu, " ").trim();
}
function walk(dir, out = []) {
	for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, e.name);
		if (e.isDirectory()) {
			if (e.name === "pagefind" || e.name === "pf" || e.name === "node_modules") continue;
			walk(p, out);
		} else if (e.name.endsWith(".html")) out.push(p);
	}
	return out;
}
/** Turn one rendered page into a document. Used for files and for crawled dev pages. */
function htmlToDoc(url, html) {
	return {
		url,
		lang: /<html[^>]*lang="([a-z-]+)"/iu.exec(html)?.[1] ?? "und",
		title: htmlToText(/<title>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? ""),
		text: htmlToText(/<main[\s\S]*?<\/main>/iu.exec(html)?.[0] ?? /<article[\s\S]*?<\/article>/iu.exec(html)?.[0] ?? /<body[\s\S]*<\/body>/iu.exec(html)?.[0] ?? html)
	};
}
/** Extract the searchable text of a built site. `<main>` is preferred over `<body>`. */
function loadSite(root) {
	return walk(root).toSorted().map((file) => {
		return htmlToDoc("/" + path.relative(root, file).split(path.sep).join("/").replace(/index\.html$/u, ""), fs.readFileSync(file, "utf8"));
	}).filter((d) => d.text.length > 0);
}
// src/host/emit.ts
/** The artifact name. Fixed: the client and every adapter agree on it. */
/**
* The artifact name. `.json` is deliberate: CDNs compress JSON by default and
* skip application/octet-stream, and the payload is binary either way.
*/
const INDEX_FILE = "flatsearch.index.json";
/**
* Shared work for every bundler adapter: read the emitted HTML, build the
* artifact, write it next to the site.
*/
function emitIndex(outDir) {
	const started = performance.now();
	const docs = loadSite(outDir);
	if (docs.length === 0) throw new Error(`flatsearch: no HTML under ${outDir}`);
	const built = buildIndex(docs);
	const file = path.join(outDir, INDEX_FILE);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, built.bytes);
	return {
		file,
		bytes: built.bytes.length,
		docs: built.docCount,
		terms: built.termCount,
		ms: performance.now() - started
	};
}
function report(result) {
	const kb = (result.bytes / 1024).toFixed(1);
	console.log(`flatsearch: ${result.docs} pages, ${result.terms} terms -> ${result.file} (${kb} KB, ${result.ms.toFixed(0)} ms)`);
}
export { emitIndex as n, report as r, INDEX_FILE as t };

//# sourceMappingURL=emit-5271a61a.mjs.map