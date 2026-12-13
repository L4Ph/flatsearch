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
  return (
    html
      // Anything the site marks as chrome. `data-pagefind-ignore` is accepted so a
      // site can switch engines without editing its templates.
      .replaceAll(
        /<([a-z][a-z\d]*)\b[^>]*\bdata-(?:flatsearch|pagefind)-ignore\b[^>]*>[\s\S]*?<\/\1>/giu,
        " ",
      )
      .replaceAll(/<(script|style|nav|aside|footer|form|template)[\s\S]*?<\/\1>/giu, " ")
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
      .trim()
  );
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

/** Turn one rendered page into a document. Used for files and for crawled dev pages. */
export function htmlToDoc(url: string, html: string): Doc {
  const lang = /<html[^>]*lang="([a-z-]+)"/iu.exec(html)?.[1] ?? "und";
  const title = htmlToText(/<title>([\s\S]*?)<\/title>/iu.exec(html)?.[1] ?? "");
  const scope =
    /<main[\s\S]*?<\/main>/iu.exec(html)?.[0] ??
    /<article[\s\S]*?<\/article>/iu.exec(html)?.[0] ??
    /<body[\s\S]*<\/body>/iu.exec(html)?.[0] ??
    html;
  return { url, lang, title, text: htmlToText(scope) };
}

/** Extract the searchable text of a built site. `<main>` is preferred over `<body>`. */
export function loadSite(root: string): Doc[] {
  return walk(root)
    .toSorted()
    .map((file) => {
      const url =
        "/" +
        path
          .relative(root, file)
          .split(path.sep)
          .join("/")
          .replace(/index\.html$/u, "");
      return htmlToDoc(url, fs.readFileSync(file, "utf8"));
    })
    .filter((d) => d.text.length > 0);
}
