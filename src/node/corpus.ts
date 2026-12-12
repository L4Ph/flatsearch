import fs from "node:fs";
import path from "node:path";

export interface Doc {
  url: string;
  lang: string;
  title: string;
  text: string;
}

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
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code =
          e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e] ?? " ";
    })
    .replace(/[\s\u3000]+/g, " ")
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
    .sort()
    .map((file) => {
      const html = fs.readFileSync(file, "utf8");
      const lang = /<html[^>]*lang="([a-z-]+)"/i.exec(html)?.[1] ?? "und";
      const title = htmlToText(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
      const scope =
        /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ??
        /<article[\s\S]*?<\/article>/i.exec(html)?.[0] ??
        /<body[\s\S]*<\/body>/i.exec(html)?.[0] ??
        html;
      const url =
        "/" +
        path
          .relative(root, file)
          .split(path.sep)
          .join("/")
          .replace(/index\.html$/, "");
      return { url, lang, title, text: htmlToText(scope) };
    })
    .filter((d) => d.text.length > 0);
}
