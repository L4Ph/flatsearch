/**
 * Path-compressed DAWG vs path-decomposed trie, on the real vocabulary.
 *
 *   node bench/dawg-size.ts [siteDir]
 */
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { loadSite } from "../src/host/corpus.ts";
import { buildPostings, icuTokenizer } from "../src/core/postings.ts";
import { buildDawg, serialize as serDawg, open as openDawg } from "./dawg.ts";
import { buildTrie, pack as packPDT, serialize as serPDT } from "../src/core/pdt-write.ts";

const SITE =
  process.argv[2] ?? process.env.SITE ?? path.join(os.homedir(), "git/copainter/docs-site/dist");
const br = (b: Uint8Array | Buffer) =>
  zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } }).length;
const pad = (s: string | number, n: number) => String(s).padStart(n);

const docs = loadSite(SITE);
const P = buildPostings(docs, icuTokenizer({ dropParticles: true }));
const terms = P.terms.map((t) => t.term);

const d = buildDawg(terms);
const dBytes = serDawg(d);
const o = openDawg(dBytes);
let bad = 0;
for (const t of terms) if (!o.has(t)) bad++;

const pdt = packPDT(buildTrie(terms));
const pdtBytes = serPDT(pdt);

const edges = d.edges.reduce((a, e) => a + e.length, 0);
const labelBytes = d.edges.reduce(
  (a, e) => a + e.reduce((x, y) => x + Buffer.byteLength(y.label), 0),
  0,
);
const chars = terms.reduce((a, t) => a + t.length, 0);

console.log(`terms ${terms.length}, chars ${chars}`);
console.log(`\ndawg   states ${d.edges.length}, edges ${edges}, label bytes ${labelBytes}`);
console.log(`pdt    nodes  ${pdt.nodeCount}, label bytes ${pdt.labels.length}`);
console.log(`dawg lookup failures: ${bad}`);
console.log(
  `\n${"structure".padEnd(12)}${pad("raw", 9)}${pad("brotli", 9)}${pad("bits/char", 11)}`,
);
console.log(
  `${"dawg".padEnd(12)}${pad(dBytes.length, 9)}${pad(br(dBytes), 9)}${pad(((br(dBytes) * 8) / chars).toFixed(2), 11)}`,
);
console.log(
  `${"pdt".padEnd(12)}${pad(pdtBytes.length, 9)}${pad(br(pdtBytes), 9)}${pad(((br(pdtBytes) * 8) / chars).toFixed(2), 11)}`,
);
console.log(`\nthe dawg needs a perfect hash to recover term ids (est. 1.2 KB)`);
console.log(
  `so compare: pdt ${br(pdtBytes)} vs dawg ${br(dBytes)} + mphf ~1200 = ${br(dBytes) + 1200}`,
);
