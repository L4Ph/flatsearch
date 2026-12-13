import type { Reader } from "./format.ts";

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
  docCount: number;
  avgLength: number;
  /** NFKC + lowercase text, used for CJK substring matching. */
  normOf(doc: number): string;
  /** Latin tokens with their character offsets. */
  latinOf(doc: number): LatinToken[];
}

interface LatinToken {
  text: string;
  at: number;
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

interface Phrase {
  /** Set when the phrase contains CJK; matched as a substring of the text. */
  cjk: string | null;
  /** Latin token sequence, matched against the document's tokens. */
  tokens: string[];
}

const PREFIX_MIN_LENGTH = 4;
const PREFIX_MAX_TERMS = 64;
/** How much a related form is worth next to the exact token. */
const RELATED_WEIGHT = 0.25;

const LATIN_WORD = /^[a-z0-9]+$/u;
const LATIN_TOKEN = /[a-z0-9]+/gu;

const normalize = (text: string): string => text.normalize("NFKC").toLowerCase();
const isCjk = (term: string): boolean => CJK.test(term);

const latinTokens = (text: string): LatinToken[] => {
  const out: LatinToken[] = [];
  for (const match of text.matchAll(LATIN_TOKEN)) out.push({ text: match[0], at: match.index });
  return out;
};

/** Non-overlapping occurrences of `needle` in `haystack`. */
function countOccurrences(haystack: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    count++;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return count;
}

function makeNormCache(reader: Reader): (doc: number) => string {
  const cache = new Map<number, string>();
  return (doc) => {
    const hit = cache.get(doc);
    if (hit !== undefined) return hit;
    const text = normalize(reader.text(doc));
    if (cache.size >= TOKEN_CACHE_MAX) {
      const oldest = cache.keys().next();
      if (oldest.done !== true) cache.delete(oldest.value);
    }
    cache.set(doc, text);
    return text;
  };
}

function makeLatinCache(reader: Reader): (doc: number) => LatinToken[] {
  const cache = new Map<number, LatinToken[]>();
  return (doc) => {
    const hit = cache.get(doc);
    if (hit !== undefined) return hit;
    const tokens = latinTokens(reader.text(doc).toLowerCase());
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

/** BM25 with term frequencies read back from the candidate's text. */
function bm25(ctx: Context, doc: number, queryTerms: QueryTerm[]): number {
  const latin = ctx.latinOf(doc);
  const dl = ctx.normOf(doc).length || 1;
  let score = 0;
  for (const term of queryTerms) {
    let tf = 0;
    if (isCjk(term.text)) {
      const text = ctx.normOf(doc);
      tf = countOccurrences(text, term.text);
      for (const form of term.forms) tf += RELATED_WEIGHT * countOccurrences(text, form);
    } else {
      for (const token of latin) {
        if (token.text === term.text) tf += 1;
        else if (term.forms.has(token.text)) tf += RELATED_WEIGHT;
      }
    }
    if (tf === 0) continue;
    score += term.idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * dl) / ctx.avgLength)));
  }
  return score;
}

interface RerankInput {
  queryTerms: QueryTerm[];
  phrases: Phrase[];
  pool: number[];
  proximity: boolean;
}

/** True when `seq` occurs as a contiguous token subsequence of `tokens`. */
function containsSequence(tokens: LatinToken[], seq: string[]): boolean {
  if (seq.length === 0) return true;
  outer: for (let i = 0; i + seq.length <= tokens.length; i++) {
    for (let j = 0; j < seq.length; j++) if (tokens[i + j].text !== seq[j]) continue outer;
    return true;
  }
  return false;
}

function matchesPhrase(ctx: Context, doc: number, phrase: Phrase): boolean {
  if (phrase.cjk !== null) return ctx.normOf(doc).includes(phrase.cjk);
  return containsSequence(ctx.latinOf(doc), phrase.tokens);
}

interface Mark {
  at: number;
  tag: number;
}

/**
 * Smallest character window that covers one occurrence of every term, or null
 * when the document is missing one. Positions are character offsets, so CJK
 * and Latin terms share a scale; the score divides by the sum of the term
 * lengths to make the window comparable across scripts.
 */
function minSpan(ctx: Context, doc: number, terms: string[]): number | null {
  const marks: Mark[] = [];
  const norm = ctx.normOf(doc);
  terms.forEach((term, tag) => {
    if (isCjk(term)) {
      let at = norm.indexOf(term);
      while (at >= 0) {
        marks.push({ at, tag });
        at = norm.indexOf(term, at + term.length);
      }
    } else {
      for (const token of ctx.latinOf(doc))
        if (token.text === term) marks.push({ at: token.at, tag });
    }
  });
  if (marks.length < terms.length) return null;
  marks.sort((a, b) => a.at - b.at);

  const seen = new Map<number, number>();
  let distinct = 0;
  let best = Number.POSITIVE_INFINITY;
  let left = 0;
  for (let right = 0; right < marks.length; right++) {
    const next = (seen.get(marks[right].tag) ?? 0) + 1;
    seen.set(marks[right].tag, next);
    if (next === 1) distinct++;
    while (distinct === terms.length) {
      best = Math.min(best, marks[right].at - marks[left].at + 1);
      const leftTag = marks[left].tag;
      const leftCount = (seen.get(leftTag) ?? 0) - 1;
      seen.set(leftTag, leftCount);
      if (leftCount === 0) distinct--;
      left++;
    }
  }
  return Number.isFinite(best) ? best : null;
}

/** Pass 2: re-score candidates with tf, drop documents that miss a phrase, and
 *  optionally boost documents where the query terms sit close together. */
function rerank(ctx: Context, input: RerankInput): Candidate[] {
  const { queryTerms, phrases, pool, proximity } = input;
  const terms = queryTerms.map((term) => term.text);
  const out: Candidate[] = [];
  for (const doc of pool) {
    if (phrases.length > 0 && !phrases.every((phrase) => matchesPhrase(ctx, doc, phrase))) continue;
    let score = bm25(ctx, doc, queryTerms);

    const title = normalize(ctx.reader.doc(doc).title);
    const titleTokens = new Set(latinTokens(title).map((token) => token.text));
    let inTitle = 0;
    for (const term of queryTerms) {
      const hit = isCjk(term.text)
        ? title.includes(term.text)
        : titleTokens.has(term.text) || [...term.forms].some((form) => titleTokens.has(form));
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
      const span = minSpan(ctx, doc, terms);
      if (span !== null) {
        const minimal = terms.reduce((sum, term) => sum + term.length, 0);
        score *= 1 + 1 / Math.max(1, span / minimal);
      }
    }
    out.push({ doc, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out;
}

function toResult(ctx: Context, candidate: Candidate, needles: string[]): SearchResult {
  const meta = ctx.reader.doc(candidate.doc);
  return {
    url: meta.url,
    title: meta.title,
    lang: meta.lang,
    score: candidate.score,
    excerpt: makeExcerpt(ctx.reader.text(candidate.doc), needles),
  };
}

function runQuery(ctx: Context, query: string, opts: SearchOptions): SearchResult[] {
  const limit = opts.limit ?? 10;
  const depth = opts.rerankDepth ?? DEFAULT_RERANK;
  const { terms, phrases, needles } = parseQuery(query, ctx.reader);
  if (terms.length === 0 && phrases.length === 0) return [];

  const queryTerms = collectTerms(ctx, terms);
  const first = firstPass(ctx, queryTerms, makeLangFilter(ctx, opts.lang));
  const poolSize = Math.min(first.candidates.length, Math.max(limit * 4, depth));
  const pool = first.candidates.slice(0, poolSize);
  const ranked = rerank(ctx, {
    queryTerms,
    phrases,
    pool,
    proximity: opts.proximity === true,
  });

  return ranked.slice(0, limit).map((candidate) => toResult(ctx, candidate, needles));
}

/** Average document length in characters, the unit bm25 normalises against. */
function averageChars(reader: Reader): number {
  let total = 0;
  for (let doc = 0; doc < reader.docCount; doc++) total += reader.text(doc).length;
  return total / Math.max(1, reader.docCount);
}

export function createSearch(reader: Reader): Search {
  const ctx: Context = {
    reader,
    docCount: reader.docCount,
    avgLength: averageChars(reader),
    normOf: makeNormCache(reader),
    latinOf: makeLatinCache(reader),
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
  reader: Reader,
): { terms: string[]; phrases: Phrase[]; needles: string[] } {
  const terms: string[] = [];
  const phrases: Phrase[] = [];
  const needles: string[] = [];
  const add = (token: string): void => {
    terms.push(token);
    needles.push(token);
  };
  const plain = (chunk: string): string[] => {
    if (CJK_CHUNK.test(chunk)) {
      const split = dictionarySplit(reader, chunk);
      if (split.length > 0) return split;
    }
    return latinTokens(chunk.toLowerCase()).map((token) => token.text);
  };
  const pattern = /"([^"]+)"|(\S+)/gu;
  for (const match of query.matchAll(pattern)) {
    if (match[1]) {
      const phrase = match[1];
      if (CJK.test(phrase)) {
        const cjk = phrase.replaceAll(/\s+/gu, "");
        phrases.push({ cjk, tokens: [] });
        needles.push(cjk);
        for (const term of dictionarySplit(reader, cjk)) add(term);
      } else {
        const tokens = latinTokens(phrase.toLowerCase()).map((token) => token.text);
        if (tokens.length > 0) {
          phrases.push({ cjk: null, tokens });
          needles.push(tokens.join(" "));
          for (const token of tokens) add(token);
        }
      }
    } else if (match[2]) {
      for (const token of plain(match[2])) add(token);
    }
  }
  return { terms: [...new Set(terms)], phrases, needles };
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

function makeExcerpt(text: string, all: string[]): string {
  const needles = all.filter((needle) => needle !== "");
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
  return `${from > 0 ? "..." : ""}${marked}${to < text.length ? "..." : ""}`;
}
