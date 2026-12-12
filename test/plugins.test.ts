import { test } from "vite-plus/test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { tinypagefind as vite } from "../src/host/vite.ts";
import { tinypagefind as astro } from "../src/host/astro.ts";
import { pluginTinypagefind as rsbuild } from "../src/host/rsbuild.ts";

const PAGE = `<!doctype html><html lang="ja"><head><title>検索の設計</title></head>
<body><main>転置インデックスと圧縮の話。検索エンジンの設計について説明します。</main></body></html>`;

function site(): string {
  const root = mkdtempSync(path.join(tmpdir(), "tpf-"));
  mkdirSync(path.join(root, "dist"), { recursive: true });
  writeFileSync(path.join(root, "dist", "index.html"), PAGE);
  writeFileSync(path.join(root, "dist", "other.html"), PAGE.replace("検索の設計", "その他"));
  return root;
}

test("vite plugin writes the index after the bundle", () => {
  const root = site();
  const plugin = vite({ silent: true });
  plugin.configResolved({ root, build: { outDir: "dist" } });
  plugin.closeBundle();
  const out = path.join(root, "dist", "tinypagefind.index");
  assert.ok(existsSync(out), out);
});

test("astro integration writes the index from astro:build:done", () => {
  const root = site();
  const integration = astro({ silent: true });
  integration.hooks["astro:build:done"]({
    dir: pathToFileURL(path.join(root, "dist") + path.sep),
  });
  assert.ok(existsSync(path.join(root, "dist", "tinypagefind.index")));
});

test("rsbuild plugin writes the index after the build", () => {
  const root = site();
  const hooks: Array<() => void | Promise<void>> = [];
  const plugin = rsbuild({ silent: true });
  plugin.setup({
    context: { distPath: path.join(root, "dist") },
    onAfterBuild: (fn) => {
      hooks.push(fn);
    },
  });
  assert.equal(hooks.length, 1);
  void hooks[0]();
  assert.ok(existsSync(path.join(root, "dist", "tinypagefind.index")));
});

import { buildIndex } from "../src/core/build.ts";
import { decodeArtifact, loadIndex } from "../src/runtime.ts";
import { gzipSync } from "node:zlib";

const SAMPLE = [
  { url: "/a/", title: "A", lang: "ja", text: "検索エンジンの設計について説明します。" },
  { url: "/b/", title: "B", lang: "ja", text: "転置インデックスと圧縮の話です。" },
];

test("runtime: opens a raw artifact", async () => {
  const built = buildIndex(SAMPLE);
  const reader = await loadIndex(
    `data:application/octet-stream;base64,${Buffer.from(built.bytes).toString("base64")}`,
  );
  assert.equal(reader.docCount, 2);
});

test("runtime: DecompressionStream handles a gzipped artifact", async () => {
  const built = buildIndex(SAMPLE);
  const gz = gzipSync(built.bytes);
  const decoded = await decodeArtifact(new Uint8Array(gz));
  const reader = await loadIndex(
    `data:application/gzip;base64,${Buffer.from(gz).toString("base64")}`,
  );
  assert.equal(reader.docCount, 2);
  assert.deepEqual(reader.postings("圧縮"), [1]);
  assert.equal(decoded.length, built.bytes.length);
});

test("plugin: pregzip writes a companion .gz", () => {
  const root = site();
  const plugin = vite({ silent: true, pregzip: true });
  plugin.configResolved({ root, build: { outDir: "dist" } });
  plugin.closeBundle();
  assert.ok(existsSync(path.join(root, "dist", "tinypagefind.index")));
  assert.ok(existsSync(path.join(root, "dist", "tinypagefind.index.gz")));
});
