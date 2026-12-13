/**
 * Validate the Krovetz port against Lucene's golden data
 * (`kstem_examples.txt`, 12k word/stem pairs), then look at the words the
 * project actually cares about.
 *
 *   node research/kstem-dict.mjs   # once
 *   node research/krovetz-bench.ts
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Krovetz, type KstemDict } from "./krovetz.ts";

const here = import.meta.dirname;
const cache = path.join(here, ".kstem");
const words = new Set(fs.readFileSync(path.join(here, "kstem-words.txt"), "utf8").split("\n"));
const tables = JSON.parse(fs.readFileSync(path.join(cache, "kstem-tables.json"), "utf8")) as {
  exceptions: string[];
  conflations: Record<string, string>;
};
const exceptions = new Set(tables.exceptions);

const dict: KstemDict = {
  entry(word) {
    if (!words.has(word)) return null;
    return { root: tables.conflations[word] ?? null, exception: exceptions.has(word) };
  },
};

const krovetz = new Krovetz(dict);

const raw = execFileSync(
  "unzip",
  ["-p", path.join(cache, "kstemTestData.zip"), "kstem_examples.txt"],
  {
    encoding: "utf8",
    maxBuffer: 32 << 20,
  },
);
let total = 0;
let ok = 0;
const bad: Array<[string, string, string]> = [];
for (const line of raw.split("\n")) {
  if (line === "") continue;
  const [word, expected] = line.split("\t");
  total++;
  const got = krovetz.stem(word);
  if (got === expected) ok++;
  else if (bad.length < 25) bad.push([word, expected, got]);
}
console.log(`agreement ${ok}/${total} (${((ok / total) * 100).toFixed(2)}%)`);
for (const [w, e, g] of bad) console.log(`  ${w} expected=${e} got=${g}`);

console.log("\nwords this project cares about");
for (const w of [
  "university",
  "universe",
  "universal",
  "organization",
  "organ",
  "analysis",
  "analyze",
  "policy",
  "police",
  "refund",
  "refunds",
  "refunded",
  "refunding",
  "child",
  "children",
  "person",
  "people",
]) {
  console.log(`  ${w.padEnd(12)} -> ${krovetz.stem(w)}`);
}
