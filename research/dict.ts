/**
 * ③ Dictionary: front-coded sorted strings vs path-decomposed trie.
 *
 *   node bench/dict.ts [siteDir]
 */
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { loadSite } from "../src/host/corpus.ts";
import { buildPostings, icuTokenizer } from "../src/core/postings.ts";
import { buildTrie, pack, serialize } from "../src/core/pdt-write.ts";
import { open } from "../src/core/pdt-read.ts";
import { writeVarint } from "../src/core/varint.ts";

const SITE =
  process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), "git/copainter/docs-site/dist");
const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));
const terms = P.terms.map((t) => t.term);

// --- front-coded strings + delta offsets
function frontCoded() {
  const out: number[] = [];
  let prev = "";
  for (const t of terms) {
    let p = 0;
    while (p < t.length && p < prev.length && t[p] === prev[p]) p++;
    writeVarint(out, p);
    const suffix = Buffer.from(t.slice(p));
    writeVarint(out, suffix.length);
    for (const b of suffix) out.push(b);
    prev = t;
  }
  const offs: number[] = [];
  let acc = 0;
  let prevOff = 0;
  for (const t of terms) {
    offs.push(acc - prevOff);
    prevOff = acc;
    acc += Buffer.byteLength(t);
  }
  offs.push(acc - prevOff);
  const offBytes: number[] = [];
  for (const o of offs) writeVarint(offBytes, o);
  return { strings: Uint8Array.from(out), offsets: Uint8Array.from(offBytes) };
}

// --- path-decomposed trie
const pdt = pack(buildTrie(terms));
const pdtBytes = serialize(pdt);
const opened = open(pdtBytes);
let bad = 0;
for (const [i, t] of terms.entries()) if (opened.lookup(t) !== i) bad++;

const fc = frontCoded();
const chars = terms.reduce((a, t) => a + t.length, 0);

console.log(`terms ${terms.length}, chars ${chars}, avg ${(chars / terms.length).toFixed(2)}`);
console.log(
  `\n${"dictionary".padEnd(24)}${pad("raw", 9)}${pad("brotli", 9)}${pad("bits/char", 11)}`,
);
const row = (name: string, raw: Uint8Array) =>
  console.log(
    `${name.padEnd(24)}${pad(raw.length, 9)}${pad(br(raw), 9)}${pad(((br(raw) * 8) / chars).toFixed(2), 11)}`,
  );
row("front-coded strings", fc.strings);
row("pdt (labels+topology)", pdtBytes);
console.log(
  `\npdt nodes ${pdt.nodeCount} (${(pdt.nodeCount / terms.length).toFixed(2)}/term), label bytes ${pdt.labels.length}`,
);
console.log(`pdt lookup failures: ${bad}`);
console.log("\nboth need the term -> postings offset table:");
console.log(`  offsets (delta varint)  ${pad(fc.offsets.length, 9)}${pad(br(fc.offsets), 9)}`);
console.log(
  `\nfront-coded total ${fc.strings.length + fc.offsets.length} raw / ${br(fc.strings) + br(fc.offsets)} brotli`,
);
console.log(
  `pdt total         ${pdtBytes.length + fc.offsets.length} raw / ${br(pdtBytes) + br(fc.offsets)} brotli`,
);
