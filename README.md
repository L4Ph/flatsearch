# flatsearch

Static full-text search in **8.4 kB of JavaScript**. No WASM, no native binary,
one artifact, one request.

```ts
import { loadIndex, createSearch } from "flatsearch";

const search = createSearch(await loadIndex("/flatsearch.index"));
const hits = search.search("ticket refund");
// [{ url, title, lang, score, excerpt: "…<mark>ticket</mark>…" }]
```

## What it is

- **Build-time index, runtime reader.** A Vite / Astro / Rsbuild plugin writes
  `flatsearch.index` next to your site. The client fetches that one file and
  runs queries in memory.
- **It ships the page text, not positions.** Phrase checks, highlighting and
  proximity ranking are computed from the text, so there is nothing positional
  to store. See [docs/RESULTS.md](docs/RESULTS.md) §4–5.
- **Headless by default.** `search()` returns plain objects. A React component
  and a DOM widget are separate, optional entry points.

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

Not on npm yet. Install from the repository until it is published:

```sh
npm install github:katsuyuki-karasawa/flatsearch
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

Options: `outFile`, `text` (default true), `positions` (default false),
`pregzip`, `silent`.

### Client

```ts
import { loadIndex, createSearch } from "flatsearch";

const reader = await loadIndex("/flatsearch.index");
const search = createSearch(reader);

search.search("query", { limit: 10 });
search.search('"exact phrase"'); // phrase
search.search("query", { proximity: true });
```

### React

```tsx
import { SearchBox } from "flatsearch/react";

<SearchBox index="/flatsearch.index" />;
```

`react` is an optional peer dependency. Use `flatsearch/react/headless` for the
`useSearch` hook without the component.

### DOM widget

```ts
import { mountSearch } from "flatsearch/ui";

mountSearch(document.querySelector("#search"), { index: "/flatsearch.index" });
```

## Docs

- [docs/RESULTS.md](docs/RESULTS.md) — measurements, rejected designs, and why
- [AGENTS.md](AGENTS.md) — toolchain notes for coding agents

## Development

```sh
vp install
vp check   # format, lint (type-aware), typecheck
vp test
vp run bench
```
