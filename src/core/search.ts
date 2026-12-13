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
  /**
   * Keep documents whose `<html lang>` matches. A bare language matches its
   * regional variants ("en" also matches "en-US").
   */
  lang?: string | string[];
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
/** Multiplier when every query term is in the title, and per-term weight otherwise. */
const TITLE_FULL = 2;
const TITLE_PARTIAL = 0.25;

/** CJK has no spaces, so compound titles need a substring check. */
const CJK = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/u;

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
  /** The document title, tokenised the same way as the text. */
  titleTokensOf(doc: number): Set<string>;
}

interface QueryTerm {
  /** The token the user typed, already normalised. */
  text: string;
  /** Documents that contain the token itself. */
  exact: number[];
  /** Documents that only contain a related form. */
  related: number[];
  /** Related surface forms, used to weight them in the second pass. */
  forms: Set<string>;
  idf: number;
}

const PREFIX_MIN_LENGTH = 4;
const PREFIX_MAX_TERMS = 64;
/** How much a related form is worth next to the exact token. */
const RELATED_WEIGHT = 0.25;

const LATIN_WORD = /^[a-z0-9]+$/u;

function makeTitleCache(reader: Reader, tokenizer: Tokenizer): (doc: number) => Set<string> {
  const cache = new Map<number, Set<string>>();
  return (doc) => {
    const hit = cache.get(doc);
    if (hit) return hit;
    const tokens = new Set(tokenizer.tokenize(reader.doc(doc).title));
    cache.set(doc, tokens);
    return tokens;
  };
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

/** Suffixes that can be stripped from a query token to recover a stem. */
const STRIPPED: Array<[string, string]> = [
  ["ies", "y"],
  ["es", ""],
  ["s", ""],
  ["ing", ""],
  ["ed", ""],
  ["ly", ""],
  ["est", ""],
  ["er", ""],
];

/** Forms that a stem can take, used when expanding from a stripped root. */
const INFLECTIONS = ["", "s", "es", "ed", "d", "ing", "ly", "er", "est"];

const isTerm = (reader: Reader, term: string): boolean =>
  reader.termsWithPrefix(term, 1)[0] === term;

/**
 * Stems obtained by stripping a suffix, kept only when the result is a real
 * term in this index. Stripping "s" from "refunds" yields "refund", which is a
 * term, so the whole refund family joins the query. Stripping "s" from "class"
 * yields "clas", which is not, so "class" is left alone.
 */
function strippedRoots(reader: Reader, word: string): string[] {
  const candidates = new Set<string>();
  for (const [suffix, replacement] of STRIPPED) {
    if (!word.endsWith(suffix)) continue;
    const stem = word.slice(0, -suffix.length);
    if (stem.length < 3) continue;
    const base = stem + replacement;
    candidates.add(base);
    if (suffix === "ing" || suffix === "ed") candidates.add(`${base}e`);
    const last = base.at(-1);
    if (last !== undefined && last === base.at(-2)) candidates.add(base.slice(0, -1));
  }
  candidates.delete(word);
  return [...candidates].filter((candidate) => isTerm(reader, candidate));
}

/**
 * Related surface forms for one query token.
 *
 * Prefix expansion covers the forward direction ("refund" reaches "refunds",
 * "refunding", "refundable"); stripped roots cover the reverse ("classes"
 * reaches "class"). The exact token always outranks both in the second pass,
 * which is what keeps "class" from losing to "classic".
 */
function relatedForms(reader: Reader, word: string): Set<string> {
  const forms = new Set<string>();
  if (!LATIN_WORD.test(word) || word.length < PREFIX_MIN_LENGTH) return forms;

  for (const term of reader.termsWithPrefix(word, PREFIX_MAX_TERMS)) {
    if (term !== word) forms.add(term);
  }

  for (const root of strippedRoots(reader, word)) {
    for (const suffix of INFLECTIONS) {
      const form = root + suffix;
      if (form !== word && isTerm(reader, form)) forms.add(form);
    }
  }
  return forms;
}

function collectTerms(ctx: Context, texts: string[]): QueryTerm[] {
  const out: QueryTerm[] = [];
  for (const text of texts) {
    const exact = ctx.reader.postings(text) ?? [];
    const forms = relatedForms(ctx.reader, text);
    const seen = new Set<number>(exact);
    const related: number[] = [];
    for (const form of forms) {
      for (const doc of ctx.reader.postings(form) ?? []) {
        if (seen.has(doc)) continue;
        seen.add(doc);
        related.push(doc);
      }
    }
    const df = exact.length > 0 ? exact.length : related.length;
    const idf = Math.log(1 + (ctx.docCount - df + 0.5) / (df + 0.5));
    out.push({ text, exact, related, forms, idf });
  }
  return out;
}

function makeLangFilter(
  ctx: Context,
  lang: string | string[] | undefined,
): ((doc: number) => boolean) | undefined {
  if (lang === undefined) return undefined;
  const wants = (Array.isArray(lang) ? lang : [lang]).map((value) => value.toLowerCase());
  return (doc) => {
    const value = ctx.reader.doc(doc).lang.toLowerCase();
    return wants.some((want) => value === want || value.startsWith(`${want}-`));
  };
}

/**
 * Pass 1: document-level presence with idf weighting. No term frequencies are
 * stored in the artifact, so the first pass only ranks documents by which query
 * terms they contain; related forms count for less.
 */
function firstPass(
  ctx: Context,
  queryTerms: QueryTerm[],
  keep?: (doc: number) => boolean,
): { scores: Float64Array; candidates: number[] } {
  const scores = new Float64Array(ctx.docCount);
  for (const term of queryTerms) {
    for (const doc of term.exact) scores[doc] += term.idf;
    for (const doc of term.related) scores[doc] += term.idf * RELATED_WEIGHT;
  }
  const candidates: number[] = [];
  for (let doc = 0; doc < ctx.docCount; doc++) {
    if (scores[doc] > 0 && (keep === undefined || keep(doc))) candidates.push(doc);
  }
  candidates.sort((a, b) => scores[b] - scores[a]);
  return { scores, candidates };
}

/** BM25 with real term frequencies read back from the candidate's text. */
function bm25(ctx: Context, queryTerms: QueryTerm[], tokens: string[]): number {
  const dl = tokens.length || 1;
  let score = 0;
  for (const term of queryTerms) {
    let tfExact = 0;
    let tfRelated = 0;
    for (const token of tokens) {
      if (token === term.text) tfExact++;
      else if (term.forms.has(token)) tfRelated++;
    }
    const tf = tfExact + RELATED_WEIGHT * tfRelated;
    if (tf === 0) continue;
    score += term.idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * dl) / ctx.avgLength)));
  }
  return score;
}

interface RerankInput {
  queryTerms: QueryTerm[];
  phrases: string[][];
  pool: number[];
  proximity: boolean;
}

/** Pass 2: re-score candidates with tf, drop documents that miss a phrase, and
 *  optionally boost documents where the query terms sit close together. */
function rerank(ctx: Context, input: RerankInput): Candidate[] {
  const { queryTerms, phrases, pool, proximity } = input;
  const terms = queryTerms.map((term) => term.text);
  const out: Candidate[] = [];
  for (const doc of pool) {
    const tokens = ctx.tokensOf(doc);
    if (phrases.length > 0 && !phrases.every((phrase) => containsSequence(tokens, phrase)))
      continue;
    let score = bm25(ctx, queryTerms, tokens);

    const title = ctx.titleTokensOf(doc);
    const titleText = ctx.reader.doc(doc).title;
    let inTitle = 0;
    for (const term of queryTerms) {
      const hit =
        title.has(term.text) ||
        [...term.forms].some((form) => title.has(form)) ||
        (CJK.test(term.text) && titleText.includes(term.text));
      if (hit) inTitle++;
    }
    if (inTitle > 0) {
      const coverage = inTitle / queryTerms.length;
      // Full coverage is the strongest signal a title can give. Partial
      // coverage stays weak so a page matching every term in its body still
      // beats one that matches fewer but names one of them in its title.
      score *= coverage === 1 ? TITLE_FULL : 1 + TITLE_PARTIAL * coverage;
    }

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
  const { terms, phrases } = parseQuery(query, ctx.tokenizer, ctx.reader);
  if (terms.length === 0 && phrases.length === 0) return [];

  const queryTerms = collectTerms(ctx, terms);
  const first = firstPass(ctx, queryTerms, makeLangFilter(ctx, opts.lang));
  const hasText = (ctx.reader.flags & 1) !== 0;
  const poolSize = hasText ? Math.min(first.candidates.length, Math.max(limit * 4, depth)) : limit;
  const pool = first.candidates.slice(0, poolSize);

  const ranked = hasText
    ? rerank(ctx, { queryTerms, phrases, pool, proximity: opts.proximity === true })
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
    titleTokensOf: makeTitleCache(reader, tokenizer),
  };
  return {
    search(query, opts = {}) {
      return runQuery(ctx, query, opts);
    },
  };
}

/** A run of CJK characters with no spaces. */
const CJK_CHUNK = /^[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+$/u;

/**
 * Split a CJK run against the index's own dictionary, longest match first.
 *
 * The build used this machine's Intl.Segmenter; the browser ships a different
 * ICU version and can split the same text differently ("制作" as one word or as
 * two), which would produce query terms the index never saw. Segmenting with
 * the dictionary removes that dependency: if 制作 is a term here, it is the
 * term we search for.
 */
function dictionarySplit(reader: Reader, chunk: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < chunk.length) {
    let matched = "";
    for (let size = Math.min(8, chunk.length - i); size >= 1; size--) {
      const candidate = chunk.slice(i, i + size);
      if (isTerm(reader, candidate)) {
        matched = candidate;
        break;
      }
    }
    if (matched === "") {
      i += 1;
      continue;
    }
    out.push(matched);
    i += matched.length;
  }
  return out;
}

function parseQuery(
  query: string,
  tokenizer: Tokenizer,
  reader: Reader,
): { terms: string[]; phrases: string[][] } {
  const terms: string[] = [];
  const phrases: string[][] = [];
  const plain = (chunk: string): string[] => {
    if (CJK_CHUNK.test(chunk)) {
      const split = dictionarySplit(reader, chunk);
      if (split.length > 0) return split;
    }
    return tokenizer.tokenize(chunk);
  };
  const pattern = /"([^"]+)"|(\S+)/gu;
  for (const match of query.matchAll(pattern)) {
    if (match[1]) {
      const tokens = tokenizer.tokenize(match[1]);
      if (tokens.length > 0) phrases.push(tokens);
      for (const token of tokens) terms.push(token);
    } else if (match[2]) {
      for (const token of plain(match[2])) terms.push(token);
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
