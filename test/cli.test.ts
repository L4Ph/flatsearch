import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect } from "vite-plus/test";
import { Flag, openIndex } from "../src/core/format.ts";
import { createSearch } from "../src/core/search.ts";

const CLI = new URL("../src/cli.ts", import.meta.url).pathname;

function site(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "flatsearch-cli-"));
  fs.writeFileSync(
    path.join(dir, "index.html"),
    `<html lang="en"><head><title>Home</title></head><body><main><p>Ticket refunds take five days.</p></main></body></html>`,
  );
  fs.mkdirSync(path.join(dir, "guide"));
  fs.writeFileSync(
    path.join(dir, "guide", "index.html"),
    `<html lang="ja"><head><title>ガイド</title></head><body><main><p>返金は五日かかります。</p></main></body></html>`,
  );
  return dir;
}

function run(args: string[]): { status: number | null; stderr: string } {
  const result = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  return { status: result.status, stderr: result.stderr };
}

test("cli: builds a searchable index for a directory", () => {
  const dir = site();
  expect(run(["--site", dir, "--silent"]).status).toBe(0);
  const file = path.join(dir, "flatsearch.index");
  const reader = openIndex(fs.readFileSync(file));
  expect(reader.docCount).toBe(2);
  expect(createSearch(reader).search("refund")[0]?.url).toBe("/");
  expect(createSearch(reader).search("返金")[0]?.url).toBe("/guide/");
});

test("cli: a positional directory works too", () => {
  const dir = site();
  expect(run([dir, "--silent"]).status).toBe(0);
  expect(fs.existsSync(path.join(dir, "flatsearch.index"))).toBe(true);
});

test("cli: --no-text drops the text section", () => {
  const dir = site();
  expect(run(["--site", dir, "--no-text", "--silent"]).status).toBe(0);
  const reader = openIndex(fs.readFileSync(path.join(dir, "flatsearch.index")));
  expect(reader.flags & Flag.hasText).toBe(0);
});

test("cli: --pregzip writes a gzip copy", () => {
  const dir = site();
  expect(run(["--site", dir, "--pregzip", "--silent"]).status).toBe(0);
  expect(fs.existsSync(path.join(dir, "flatsearch.index.gz"))).toBe(true);
});

test("cli: a missing site directory exits non-zero", () => {
  const result = run(["--site", path.join(os.tmpdir(), "flatsearch-does-not-exist")]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("not a directory");
});
