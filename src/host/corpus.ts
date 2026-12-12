import fs from "node:fs";
import type { Doc } from "../core/doc.ts";
import path from "node:path";

export type { Doc } from "../core/doc.ts";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function htmlToText(html: string): string {
  return html
    .replaceAll(/<script[\s\S]*?<\/script>/giu, " ")
    .replaceAll(/<style[\s\S]*?<\/style>/giu, " ")
    .replaceAll(/<nav[\s\S]*?<\/nav>/giu, " ")
    .replaceAll(/<footer[\s\S]*?<\/footer>/giu, " ")
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(/&(#x?[0-9a-f]+|[a-z]+);/giu, (match, entity: string) => {
      if (entity.startsWith("#")) {
        const hex = entity[1] === "x" || entity[1] === "X";
        const code = hex ? Number(`0x${entity.slice(2)}`) : Number(entity.slice(1));
        return Number.isFinite(code) ? String.fromCodePoint(code) : match;
      }
      return ENTITIES[entity] ?? " ";
    })
    .replaceAll(/[\s\u3000]+/gu, " ")
    .trim();
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "pagefind" || e.name === "pf" || e.name === "node_modules") continue;
      walk(p, out);
    } else if (e.name.endsWith(".html")) {
      out.push(p);
    }
  }
  return out;
}

/** Extract the searchable text of a built site. `<main>` is preferred over `<body>`. */
export function loadSite(root: string): Doc[] {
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
      const url =
        "/" +
        path
          .relative(root, file)
          .split(path.sep)
          .join("/")
          .replace(/index\.html$/u, "");
      return { url, lang, title, text: htmlToText(scope) };
    })
    .filter((d) => d.text.length > 0);
}
