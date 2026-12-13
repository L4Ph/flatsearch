/**
 * Krovetz's rules, but gated by the site's own vocabulary instead of the
 * 28k-word KStem dictionary.
 *
 * The point: a static search index already ships every term the site contains,
 * so "is this candidate stem a real word here?" can be answered for free. The
 * rules cost 2.2 kB; the dictionary costs 74 kB.
 *
 *   node research/kstem-dict.ts      # once
 *   node research/krovetz-corpus.ts [siteDir]
 */
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { loadSite } from "../src/host/corpus.ts";
import { icuTokenizer } from "../src/core/postings.ts";
import { Krovetz, type DictEntry, type KstemDict } from "./krovetz.ts";

const SITE =
  process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), "git/copainter/docs-site/dist");
const here = import.meta.dirname;

// ---------------------------------------------------------------- full KStem
const words = new Set(fs.readFileSync(path.join(here, "kstem-words.txt"), "utf8").split("\n"));
const tables = JSON.parse(fs.readFileSync(path.join(here, ".kstem/kstem-tables.json"), "utf8")) as {
  exceptions: string[];
  conflations: Record<string, string>;
};
const exceptions = new Set(tables.exceptions);
const fullDict: KstemDict = {
  entry(word: string): DictEntry | null {
    if (!words.has(word)) return null;
    return { root: tables.conflations[word] ?? null, exception: exceptions.has(word) };
  },
};

// ---------------------------------------------------------------- the corpus
const tokenizer = icuTokenizer({ dropParticles: true });
const docs = loadSite(SITE).filter((d) => d.lang === "en");
const vocab = new Set<string>();
for (const doc of docs) for (const token of tokenizer.tokenize(doc.text)) vocab.add(token);

const gatedDict: KstemDict = {
  entry(word: string): DictEntry | null {
    return vocab.has(word) ? { root: null, exception: false } : null;
  },
};

const full = new Krovetz(fullDict);
const gated = new Krovetz(gatedDict, { direct: false });

// ------------------------------------------------------------------ compare
const terms = [...vocab].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const changedByFull = terms.filter((w) => full.stem(w) !== w);
const changedByGated = terms.filter((w) => gated.stem(w) !== w);
let agree = 0;
const differ: Array<[string, string, string]> = [];
for (const word of terms) {
  const a = full.stem(word);
  const b = gated.stem(word);
  if (a === b) agree++;
  else if (differ.length < 15) {
    differ.push([word, a, b]);
  }
}

const start = performance.now();
for (const word of terms) gated.stem(word);
const elapsed = performance.now() - start;

console.log(`site ${SITE}`);
console.log(`english pages ${docs.length}, vocabulary ${vocab.size}`);
console.log(`\nfull KStem dictionary: ${words.size} words`);
console.log(`corpus vocabulary:     ${vocab.size} words (already shipped in the index)`);
console.log(
  `\nwords the rules change: full ${changedByFull.length}, gated ${changedByGated.length}`,
);
console.log(
  `agreement on the vocabulary: ${agree}/${terms.length} (${((agree / terms.length) * 100).toFixed(1)}%)`,
);
const gatedAgrees = changedByGated.filter((w) => gated.stem(w) === full.stem(w)).length;
console.log(
  `precision among words the gated rules change: ${gatedAgrees}/${changedByGated.length} (${((gatedAgrees / changedByGated.length) * 100).toFixed(1)}%)`,
);
console.log(`gated stemming: ${elapsed.toFixed(1)} ms for ${terms.length} words`);

if (differ.length > 0) {
  console.log(`\nwhere they differ (word, full, gated)`);
  for (const [w, a, b] of differ) console.log(`  ${w.padEnd(16)} ${a.padEnd(14)} ${b}`);
}

console.log(`\nexamples the gated version conflates`);
let shown = 0;
for (const word of changedByGated) {
  if (shown++ === 12) break;
  console.log(`  ${word} -> ${gated.stem(word)}`);
}
