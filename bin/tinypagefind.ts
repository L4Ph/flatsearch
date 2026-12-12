#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { loadSite } from '../src/corpus.ts';
import { buildIndex } from '../src/build.ts';
import { openIndex } from '../src/format.ts';
import { createSearch } from '../src/search.ts';

const [, , command, ...rest] = process.argv;

function usage(): never {
  console.error(`tinypagefind

  build <siteDir> [--out=file] [--no-text] [--positions]
  search <indexFile> <query...>
  stats <indexFile>`);
  process.exit(1);
}

const flag = (name: string) => rest.find((a) => a === `--${name}`);
const option = (name: string) => rest.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];

if (command === 'build') {
  const site = rest.find((a) => !a.startsWith('--'));
  if (!site) usage();
  const out = option('out') ?? path.join(process.cwd(), 'tinypagefind.index');
  const docs = loadSite(site);
  if (docs.length === 0) {
    console.error(`no HTML found under ${site}`);
    process.exit(1);
  }
  const started = performance.now();
  const built = buildIndex(docs, { text: !flag('no-text'), positions: !!flag('positions') });
  fs.writeFileSync(out, built.bytes);
  const ms = performance.now() - started;
  console.log(`${docs.length} pages, ${built.termCount} terms -> ${out}`);
  console.log(`${(built.bytes.length / 1024).toFixed(1)} KB in ${ms.toFixed(0)} ms`);
  for (const [k, v] of Object.entries(built.stats)) {
    if (k === 'total' || k === 'header') continue;
    console.log(`  ${k.padEnd(11)} ${(v / 1024).toFixed(1).padStart(7)} KB`);
  }
} else if (command === 'search') {
  const file = rest[0];
  const query = rest.slice(1).join(' ');
  if (!file || !query) usage();
  const reader = openIndex(fs.readFileSync(file));
  const search = createSearch(reader);
  const started = performance.now();
  const hits = search.search(query, { limit: 10 });
  const ms = performance.now() - started;
  console.log(`${hits.length} hits in ${ms.toFixed(1)} ms\n`);
  for (const h of hits) {
    console.log(`${h.url}  ${h.title}`);
    console.log(`  ${h.excerpt.replace(/\s+/g, ' ')}`);
    console.log();
  }
} else if (command === 'stats') {
  const file = rest[0];
  if (!file) usage();
  const reader = openIndex(fs.readFileSync(file));
  console.log(`docs ${reader.docCount}  terms ${reader.termCount}  flags ${reader.flags}`);
  for (const [k, v] of Object.entries(reader.stats)) console.log(`  ${k.padEnd(11)} ${(v / 1024).toFixed(1).padStart(7)} KB`);
} else {
  usage();
}
