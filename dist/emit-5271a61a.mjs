import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { n as buildIndex } from "./build-5dab3290.mjs";
// src/host/corpus.ts
const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
function htmlToText(html) {
  return html
    .replaceAll(/<script[\s\S]*?<\/script>/giu, " ")
    .replaceAll(/<style[\s\S]*?<\/style>/giu, " ")
    .replaceAll(/<nav[\s\S]*?<\/nav>/giu, " ")
    .replaceAll(/<footer[\s\S]*?<\/footer>/giu, " ")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(/&(#x?[0-9a-f]+|[a-z]+);/giu, (match, entity) => {
      if (entity.startsWith("#")) {
        const code =
          entity[1] === "x" || entity[1] === "X"
            ? Number(`0x${entity.slice(2)}`)
            : Number(entity.slice(1));
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[entity] ?? " ";
    })
    .replaceAll(/[\s\u3000]+/gu, " ")
    .trim();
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
/** Extract the searchable text of a built site. `<main>` is preferred over `<body>`. */
function loadSite(root) {
  return walk(root)
    .toSorted()
    .map((file) => {
      const html = fs.readFileSync(file, "utf8");
      const lang = /<html[^>]*lang="([a-z-]+)"/iu.exec(html)?.[1] ?? "und";
      const title = htmlToText(/<title>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? "");
      const scope =
        /<main[\s\S]*?<\/main>/iu.exec(html)?.[0] ??
        /<article[\s\S]*?<\/article>/iu.exec(html)?.[0] ??
        /<body[\s\S]*<\/body>/iu.exec(html)?.[0] ??
        html;
      return {
        url:
          "/" +
          path
            .relative(root, file)
            .split(path.sep)
            .join("/")
            .replace(/index\.html$/u, ""),
        lang,
        title,
        text: htmlToText(scope),
      };
    })
    .filter((d) => d.text.length > 0);
}
// src/host/emit.ts
/**
 * Shared work for every bundler adapter: read the emitted HTML, build the
 * artifact, write it next to the site.
 */
function emitIndex(outDir, opts = {}) {
  const started = performance.now();
  const docs = loadSite(outDir);
  if (docs.length === 0) throw new Error(`tinypagefind: no HTML under ${outDir}`);
  const built = buildIndex(docs, opts);
  const file = path.join(outDir, opts.outFile ?? "tinypagefind.index");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, built.bytes);
  if (opts.pregzip === true)
    fs.writeFileSync(`${file}.gz`, zlib.gzipSync(built.bytes, { level: 9 }));
  return {
    file,
    bytes: built.bytes.length,
    docs: built.docCount,
    terms: built.termCount,
    ms: performance.now() - started,
  };
}
function report(result, silent) {
  if (silent === true) return;
  const kb = (result.bytes / 1024).toFixed(1);
  console.log(
    `tinypagefind: ${result.docs} pages, ${result.terms} terms -> ${result.file} (${kb} KB, ${result.ms.toFixed(0)} ms)`,
  );
}
export { report as n, emitIndex as t };

//# sourceMappingURL=emit-5271a61a.mjs.map
