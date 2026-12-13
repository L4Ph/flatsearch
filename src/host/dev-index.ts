import { buildIndex } from "../core/build.ts";
import type { Doc } from "../core/doc.ts";
import { htmlToDoc } from "./corpus.ts";

/** Files that are never pages, even if something links to them. */
const ASSET =
  /\.(?:png|jpe?g|gif|svg|webp|avif|ico|css|js|mjs|json|xml|txt|map|woff2?|ttf|otf|zip|pdf|mp4|webm)$/iu;

const SKIP = ["/pagefind/", "/_astro/", "/_image", "/@vite/", "/@id/", "/@fs/"];

/** Every same-origin page link in a rendered document. */
export function extractLinks(html: string, base: string): string[] {
  const origin = new URL(base).origin;
  const out: string[] = [];
  for (const match of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/giu)) {
    const raw = match[1];
    if (raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("tel:")) continue;
    let url: URL;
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

export interface CrawlOptions {
  maxPages?: number;
  concurrency?: number;
}

/**
 * Build documents by walking the running dev server.
 *
 * `astro dev` renders pages on request and never writes them, so the emitted
 * HTML a production build would scan does not exist. The integration crawls its
 * own server instead: same HTML, same extraction, and the index tracks whatever
 * the dev server currently renders.
 */
export async function crawlSite(base: string, opts: CrawlOptions = {}): Promise<Doc[]> {
  const maxPages = opts.maxPages ?? 2000;
  const concurrency = opts.concurrency ?? 8;
  const seen = new Set<string>(["/"]);
  const docs: Doc[] = [];

  const fetchPage = async (path: string): Promise<{ path: string; html: string } | null> => {
    try {
      const res = await fetch(new URL(path, base), { headers: { accept: "text/html" } });
      if (!res.ok) return null;
      if (!(res.headers.get("content-type") ?? "").includes("text/html")) return null;
      return { path, html: await res.text() };
    } catch {
      return null;
    }
  };

  // Recursion rather than a while loop: each level drains one batch, so the
  // concurrency stays bounded without an await inside a loop.
  const drain = async (queue: string[]): Promise<void> => {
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
export async function buildDevIndex(base: string, opts: CrawlOptions = {}): Promise<Uint8Array> {
  const docs = await crawlSite(base, opts);
  if (docs.length === 0) throw new Error("flatsearch: the dev server returned no HTML pages");
  return buildIndex(docs).bytes;
}
