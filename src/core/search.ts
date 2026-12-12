import type { Reader } from "./format.ts";
import { icuTokenizer, type Tokenizer } from "./postings.ts";

export interface SearchResult {
  url: string;
  title: string;
  lang: string;
  score: number;
  excerpt: string;
}

export interface SearchOptions {
  limit?: number;
  /** Re-rank the top candidates with proximity. Needs the text in the artifact. */
  proximity?: boolean;
  /** How many candidates to re-rank with tf + proximity. */
  rerankDepth?: number;
}

export interface Search {
  search(query: string, opts?: SearchOptions): SearchResult[];
}

const K1 = 1.2;
const B = 0.75;
const EXCERPT_BEFORE = 80;
const EXCERPT_AFTER = 160;
const DEFAULT_RERANK = 60;
const TOKEN_CACHE_MAX = 512;

interface Candidate {
  doc: number;
  score: number;
}

interface Context {
  reader: Reader;
  tokenizer: Tokenizer;
  docCount: number;
  avgLength: number;
  tokensOf(doc: number): string[];
}

interface FirstPass {
  scores: Float64Array;
  df: Map<string, number>;
  /** Document ids with a non-zero score, best first. */
  candidates: number[];
}

function makeTokenCache(reader: Reader, tokenizer: Tokenizer): (doc: number) => string[] {
  const cache = new Map<number, string[]>();
  return (doc) => {
    const hit = cache.get(doc);
    if (hit) return hit;
    const tokens = tokenizer.tokenize(reader.text(doc));
    if (cache.size >= TOKEN_CACHE_MAX) {
      const oldest = cache.keys().next();
      if (oldest.done !== true) cache.delete(oldest.value);
    }
    cache.set(doc, tokens);
    return tokens;
  };
}

/**
 * Pass 1: document-level presence with idf weighting. No term frequencies are
 * stored in the artifact, so the first pass only ranks documents by which query
 * terms they contain.
 */
function firstPass(ctx: Context, terms: string[]): FirstPass {
  const scores = new Float64Array(ctx.docCount);
  const df = new Map<string, number>();
  for (const term of terms) {
    const ids = ctx.reader.postings(term);
    if (!ids) continue;
    df.set(term, ids.length);
    const idf = Math.log(1 + (ctx.docCount - ids.length + 0.5) / (ids.length + 0.5));
    for (const doc of ids) scores[doc] += idf;
  }
  const candidates: number[] = [];
  for (let doc = 0; doc < ctx.docCount; doc++) if (scores[doc] > 0) candidates.push(doc);
  candidates.sort((a, b) => scores[b] - scores[a]);
  return { scores, df, candidates };
}

/** BM25 with real term frequencies, read back from the candidate's text. */
function bm25(
  ctx: Context,
  doc: number,
  terms: string[],
  df: Map<string, number>,
  tokens: string[],
): number {
  const dl = tokens.length || 1;
  let score = 0;
  for (const term of terms) {
    let tf = 0;
    for (const token of tokens) if (token === term) tf++;
    if (tf === 0) continue;
    const n = df.get(term) ?? ctx.docCount;
    const idf = Math.log(1 + (ctx.docCount - n + 0.5) / (n + 0.5));
    score += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * dl) / ctx.avgLength)));
  }
  return score;
}

interface RerankInput {
  terms: string[];
  phrases: string[][];
  df: Map<string, number>;
  pool: number[];
  proximity: boolean;
}

/** Pass 2: re-score candidates with tf, drop documents that miss a phrase, and
 *  optionally boost documents where the query terms sit close together. */
function rerank(ctx: Context, input: RerankInput): Candidate[] {
  const { terms, phrases, df, pool, proximity } = input;
  const out: Candidate[] = [];
  for (const doc of pool) {
    const tokens = ctx.tokensOf(doc);
    if (phrases.length > 0 && !phrases.every((phrase) => containsSequence(tokens, phrase)))
      continue;
    let score = bm25(ctx, doc, terms, df, tokens);
    if (proximity && terms.length > 1) {
      const span = minSpan(tokens, terms);
      if (span !== null) score *= 1 + 2 / span;
    }
    out.push({ doc, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

function toResult(
  ctx: Context,
  candidate: Candidate,
  terms: string[],
  phrases: string[][],
  hasText: boolean,
): SearchResult {
  const meta = ctx.reader.doc(candidate.doc);
  return {
    url: meta.url,
    title: meta.title,
    lang: meta.lang,
    score: candidate.score,
    excerpt: hasText ? makeExcerpt(ctx.reader.text(candidate.doc), terms, phrases) : "",
  };
}

function runQuery(ctx: Context, query: string, opts: SearchOptions): SearchResult[] {
  const limit = opts.limit ?? 10;
  const depth = opts.rerankDepth ?? DEFAULT_RERANK;
  const { terms, phrases } = parseQuery(query, ctx.tokenizer);
  if (terms.length === 0 && phrases.length === 0) return [];

  const first = firstPass(ctx, terms);
  const hasText = (ctx.reader.flags & 1) !== 0;
  const poolSize = hasText ? Math.min(first.candidates.length, Math.max(limit * 4, depth)) : limit;
  const pool = first.candidates.slice(0, poolSize);

  const ranked = hasText
    ? rerank(ctx, { terms, phrases, df: first.df, pool, proximity: opts.proximity === true })
    : pool.map((doc) => ({ doc, score: first.scores[doc] }));

  return ranked
    .slice(0, limit)
    .map((candidate) => toResult(ctx, candidate, terms, phrases, hasText));
}

export function createSearch(
  reader: Reader,
  tokenizer: Tokenizer = icuTokenizer({ dropParticles: true }),
): Search {
  const ctx: Context = {
    reader,
    tokenizer,
    docCount: reader.docCount,
    avgLength: reader.avgLength,
    tokensOf: makeTokenCache(reader, tokenizer),
  };
  return {
    search(query, opts = {}) {
      return runQuery(ctx, query, opts);
    },
  };
}

function parseQuery(query: string, tokenizer: Tokenizer): { terms: string[]; phrases: string[][] } {
  const terms: string[] = [];
  const phrases: string[][] = [];
  const pattern = /"([^"]+)"|(\S+)/gu;
  for (const match of query.matchAll(pattern)) {
    if (match[1]) {
      const tokens = tokenizer.tokenize(match[1]);
      if (tokens.length > 0) phrases.push(tokens);
      for (const token of tokens) terms.push(token);
    } else if (match[2]) {
      for (const token of tokenizer.tokenize(match[2])) terms.push(token);
    }
  }
  return { terms: [...new Set(terms)], phrases };
}

/** True when `seq` occurs as a contiguous token subsequence of `tokens`. */
function containsSequence(tokens: string[], seq: string[]): boolean {
  if (seq.length === 0) return true;
  outer: for (let i = 0; i + seq.length <= tokens.length; i++) {
    for (let j = 0; j < seq.length; j++) if (tokens[i + j] !== seq[j]) continue outer;
    return true;
  }
  return false;
}

function minSpan(tokens: string[], terms: string[]): number | null {
  const tagOf = new Map(terms.map((term, index) => [term, index]));
  const items: Array<{ pos: number; tag: number }> = [];
  tokens.forEach((token, pos) => {
    const tag = tagOf.get(token);
    if (tag !== undefined) items.push({ pos, tag });
  });
  if (items.length < terms.length) return null;
  const seen = new Map<number, number>();
  let distinct = 0;
  let best = Number.POSITIVE_INFINITY;
  let left = 0;
  for (let right = 0; right < items.length; right++) {
    const tag = items[right].tag;
    const next = (seen.get(tag) ?? 0) + 1;
    seen.set(tag, next);
    if (next === 1) distinct++;
    while (distinct === terms.length) {
      best = Math.min(best, items[right].pos - items[left].pos + 1);
      const leftTag = items[left].tag;
      const leftCount = (seen.get(leftTag) ?? 0) - 1;
      seen.set(leftTag, leftCount);
      if (leftCount === 0) distinct--;
      left++;
    }
  }
  return Number.isFinite(best) ? best : null;
}

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"]/gu, (char) => HTML_ESCAPES[char] ?? char);
}

function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function makeExcerpt(text: string, terms: string[], phrases: string[][]): string {
  const needles = [...phrases.map((phrase) => phrase.join(" ")), ...terms].filter(
    (needle) => needle !== "",
  );
  const haystack = text.normalize("NFKC").toLowerCase();
  let at = -1;
  for (const needle of needles) {
    const index = haystack.indexOf(needle);
    if (index >= 0 && (at < 0 || index < at)) at = index;
  }
  const from = Math.max(0, at - EXCERPT_BEFORE);
  const to = Math.min(text.length, Math.max(0, at) + EXCERPT_AFTER);
  const slice = escapeHtml(text.slice(from, to).trim());
  if (needles.length === 0) return slice;
  const pattern = new RegExp(`(${needles.map((needle) => escapeRegExp(needle)).join("|")})`, "giu");
  const marked = slice.replaceAll(pattern, "<mark>$1</mark>");
  return `${from > 0 ? "…" : ""}${marked}${to < text.length ? "…" : ""}`;
}
