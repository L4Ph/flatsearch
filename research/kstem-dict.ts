/**
 * Fetch KStem's dictionary and golden test data from Lucene's Apache-2.0
 * sources.
 *
 * Krovetz's algorithm gates every rule on a dictionary lookup, so the
 * dictionary is not optional: without it the stemmer degenerates. The list is
 * ~28k words (74 kB brotli), which is why it is fetched into a gitignored
 * cache rather than committed.
 *
 *   node research/kstem-dict.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = import.meta.dirname;
const BASE = "https://raw.githubusercontent.com/apache/lucene/main/lucene/analysis/common/src";
const EN = `${BASE}/java/org/apache/lucene/analysis/en`;
const TEST = `${BASE}/test/org/apache/lucene/analysis/en`;
const CACHE = path.join(HERE, ".kstem");
fs.mkdirSync(CACHE, { recursive: true });

async function grab(url: string, file: string): Promise<string> {
  const target = path.join(CACHE, file);
  if (fs.existsSync(target)) return fs.readFileSync(target, "utf8");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const body = await res.text();
  fs.writeFileSync(target, body);
  return body;
}

/** Every quoted string in a named Java array initialiser. */
function strings(java: string, name: string): string[] {
  const start = java.indexOf(`String[] ${name}`);
  if (start < 0) throw new Error(`missing ${name}`);
  const end = java.indexOf("};", start);
  return [...java.slice(start, end).matchAll(/"([a-z]+)"/gu)].map((m) => m[1]);
}

/** Every `{"key", "value"}` pair in a named Java array initialiser. */
function pairs(java: string, name: string): Record<string, string> {
  const start = java.indexOf(`String[][] ${name}`);
  if (start < 0) throw new Error(`missing ${name}`);
  const end = java.indexOf("};", start);
  const out: Record<string, string> = {};
  for (const m of java.slice(start, end).matchAll(/\{"([a-z]+)",\s*"([a-z]+)"\}/gu)) {
    out[m[1]] = m[2];
  }
  return out;
}

const sources = await Promise.all(
  Array.from({ length: 8 }, (_, i) =>
    grab(`${EN}/KStemData${i + 1}.java`, `KStemData${i + 1}.java`),
  ),
);
const words = new Set<string>();
for (const body of sources) for (const m of body.matchAll(/"([a-z]+)"/gu)) words.add(m[1]);

const java = await grab(`${EN}/KStemmer.java`, "KStemmer.java");
const exceptions = new Set(strings(java, "exceptionWords"));
const conflations = { ...pairs(java, "directConflations"), ...pairs(java, "countryNationality") };

for (const word of exceptions) words.add(word);
for (const key of Object.keys(conflations)) words.add(key);
for (const word of strings(java, "supplementDict")) words.add(word);
for (const word of strings(java, "properNouns")) words.add(word);

const sorted = [...words].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
fs.writeFileSync(path.join(HERE, "kstem-words.txt"), sorted.join("\n"));
fs.writeFileSync(
  path.join(CACHE, "kstem-tables.json"),
  JSON.stringify({ exceptions: [...exceptions], conflations }),
);

const zip = await fetch(`${TEST}/kstemTestData.zip`).then((r) => r.arrayBuffer());
fs.writeFileSync(path.join(CACHE, "kstemTestData.zip"), Buffer.from(zip));

console.log(
  `words ${words.size}, exceptions ${exceptions.size}, conflations ${Object.keys(conflations).length}`,
);
console.log(`cache ${CACHE}`);
