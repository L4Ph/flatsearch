# flatsearch

Static full-text search in **8.4 kB of JavaScript**. No WASM, no native binary,
one artifact, one request.

```ts
import { loadIndex, createSearch } from "flatsearch";

const engine = createSearch(await loadIndex("/flatsearch.index"));
const hits = engine.search("ticket refund");
// [{ url, title, lang, score, excerpt: "…<mark>ticket</mark>…" }]
```

## What it is

- **Build-time index, runtime reader.** A Vite / Astro / Rsbuild plugin writes
  `flatsearch.index` next to your site. The client fetches that one file and
  runs queries in memory.
- **It ships the page text, not positions.** Phrase checks, highlighting and
  proximity ranking are computed from the text, so there is nothing positional
  to store.
- **Morphology without a stemmer.** English plurals and inflections are reached
  by expanding the query over the index's own vocabulary, not by shipping a
  stemmer. Exact forms rank above related ones.
- **Serve it compressed.** 303 KB on disk, 81 KB over the wire. See
  [Compression](#compression).
- **You decide what is indexed.** `<main>` by default, chrome dropped, and
  `data-flatsearch-ignore` for everything else.
- **Headless by default.** `search()` returns plain objects. The React
  component is a separate, optional entry point.

## Difference from Pagefind

Same site, same `<main>` extraction, 149 pages, 4 languages:

|                  |                          Pagefind 1.6 |      flatsearch |
| ---------------- | ------------------------------------: | --------------: |
| Transfer         |                                474 KB |       **80 KB** |
| Round trips      | 4 (entry → wasm → chunks → fragments) |           **1** |
| Runtime          |                 WASM 55 KB + JS 12 KB | **8.4 kB gzip** |
| Build            |                 13.5 MB native binary |       Node only |
| Stored positions |                              required |            none |

## Install

```sh
npm install flatsearch
```

## Usage

```ts
// vite.config.ts
import { flatsearch } from "flatsearch/vite";
export default { plugins: [flatsearch()] };
```

```js
// astro.config.mjs
import { flatsearch } from "flatsearch/astro";
export default { integrations: [flatsearch()] };
```

```ts
// rsbuild.config.ts
import { pluginFlatsearch } from "flatsearch/rsbuild";
export default { plugins: [pluginFlatsearch()] };
```

There are no options. The artifact is always `flatsearch.index`, always carries
the page text, and is written next to your site.

### Compression

The artifact is binary and 303 KB. Brotli takes it to 81 KB, and the browser
decompresses transparently, so there is nothing to do in the client. The
trouble is that hosts often compress a fixed list of content types, and
`application/octet-stream` is not on it.

Cloudflare and Netlify read a `_headers` file, so label the response as JSON:

```
/flatsearch.index
  Content-Type: application/json
```

nginx compresses by content type too:

```
gzip on;
gzip_types application/octet-stream;
```

Both keep the file and its name unchanged; only the response header differs. A
host that cannot do either sends the full 303 KB.

`astro dev` serves the index from your last `astro build`; it warns at startup
when that file does not exist yet.

### CLI

For generators that cannot run JavaScript at the end of their build — Hugo,
Jekyll, Eleventy, Next export, plain HTML:

```sh
npx flatsearch --site public
```

`--site` is the only flag. The CLI and the adapters call the same code, so the
artifact is identical.

### Indexed text

`<main>` is used when present, otherwise `<article>`, otherwise `<body>`.
`nav`, `aside`, `footer`, `script`, `style`, `form` and `template` are dropped.
Mark anything else that should stay out:

```html
<main>
  <article>
    <h1>Getting started</h1>
    <div data-flatsearch-ignore>
      <time>Updated 2026-11-04</time>
      <a href="/guide/getting-started.md">Markdown</a>
    </div>
    <p>Only this text is indexed.</p>
  </article>
</main>
```

`data-pagefind-ignore` is accepted as an alias, so a Pagefind site can switch
without editing its templates.

### Queries

```ts
import { loadIndex, createSearch } from "flatsearch";

// `engine` is whatever you name the object createSearch returns.
const engine = createSearch(await loadIndex("/flatsearch.index"));

engine.search("ticket refund"); // SearchResult[]
engine.search("ticket refund", { limit: 5 }); // how many results (default 10)
engine.search('"ticket refund"'); // phrase query
engine.search("ticket refund", { proximity: true }); // reward terms that sit together
engine.search("refund", { lang: "en" }); // <html lang>; "en" also matches "en-US"
```

### React

```tsx
import { SearchBox } from "flatsearch/react";

export function Header() {
  return <SearchBox index="/flatsearch.index" />;
}
```

`react` is an optional peer dependency. Use `flatsearch/react/headless` for the
`useSearch` hook without the component.
