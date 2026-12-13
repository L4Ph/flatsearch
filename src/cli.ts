#!/usr/bin/env node
/**
 * flatsearch — build a search index for a directory of static HTML.
 *
 *   flatsearch --site public
 *   flatsearch public --pregzip
 *
 * This is the adapter for generators that cannot run JavaScript at the end of
 * their build (Hugo, Jekyll, anything that emits files and stops). The Vite,
 * Astro and Rsbuild adapters call the same emitIndex, so the output is the
 * same either way.
 */
import fs from "node:fs";
import path from "node:path";
import { emitIndex, report } from "./host/emit.ts";

const USAGE = `flatsearch — static full-text search index builder

Usage:
  flatsearch --site <dir> [options]
  flatsearch <dir> [options]

Options:
  -s, --site <dir>    Directory of built HTML
      --out-file <n>  Index file name inside <dir> (default: flatsearch.index)
      --no-text       Do not embed page text (smaller; no excerpts or phrases)
      --pregzip       Also write <file>.gz
      --silent        Do not print stats
  -v, --version       Print the version
  -h, --help          Print this message`;

interface Options {
  site: string;
  outFile?: string;
  text?: boolean;
  pregzip?: boolean;
  silent?: boolean;
}

type Parsed = Options | "help" | "version";

function fail(message: string): never {
  console.error(`flatsearch: ${message}`);
  console.error("Run `flatsearch --help` for usage.");
  process.exit(1);
}

function parse(argv: string[]): Parsed {
  const options: Partial<Options> = {};
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = (): string => {
      const next = argv[++i];
      if (next === undefined) fail(`${arg} needs a value`);
      return next;
    };

    if (arg === "--help" || arg === "-h") return "help";
    if (arg === "--version" || arg === "-v") return "version";
    if (arg === "--site" || arg === "-s") options.site = value();
    else if (arg === "--out-file") options.outFile = value();
    else if (arg === "--no-text") options.text = false;
    else if (arg === "--pregzip") options.pregzip = true;
    else if (arg === "--silent") options.silent = true;
    else if (arg.startsWith("-")) fail(`unknown option ${arg}`);
    else positional.push(arg);
  }

  if (positional.length > 1) fail(`unexpected argument ${positional[1]}`);
  const site = options.site ?? positional[0];
  if (site === undefined) fail("no --site directory given");
  return { ...options, site };
}

function version(): string {
  const file = new URL("../package.json", import.meta.url);
  const pkg: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (
    typeof pkg === "object" &&
    pkg !== null &&
    "version" in pkg &&
    typeof pkg.version === "string"
  ) {
    return pkg.version;
  }
  return "0.0.0";
}

function main(): void {
  const parsed = parse(process.argv.slice(2));
  if (parsed === "help") {
    console.log(USAGE);
    return;
  }
  if (parsed === "version") {
    console.log(version());
    return;
  }

  const dir = path.resolve(parsed.site);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    fail(`${parsed.site} is not a directory`);
  }

  try {
    const result = emitIndex(dir, {
      ...(parsed.outFile === undefined ? {} : { outFile: parsed.outFile }),
      ...(parsed.text === undefined ? {} : { text: parsed.text }),
      ...(parsed.pregzip === undefined ? {} : { pregzip: parsed.pregzip }),
      silent: parsed.silent,
    });
    report(result, parsed.silent);
  } catch (cause) {
    fail(cause instanceof Error ? cause.message : String(cause));
  }
}

main();
