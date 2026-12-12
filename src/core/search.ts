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
/** Candidates re-scored with real term frequencies. */
const DEFAULT_RERANK = 60;

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function createSearch(
  reader: Reader,
  tokenizer: Tokenizer = icuTokenizer({ dropParticles: true }),
): Search {
  const N = reader.docCount;
  const avg = reader.avgLength;
  // Tokenising a document is the expensive part of a query, and the same
  // documents come up again while the user types, so keep a bounded cache.
  const tokenCache = new Map<number, string[]>();
  const CACHE_MAX = 512;
  const tokensOf = (d: number): string[] => {
    const hit = tokenCache.get(d);
    if (hit) return hit;
    const tokens = tokenizer.tokenize(reader.text(d));
    if (tokenCache.size >= CACHE_MAX) tokenCache.delete(tokenCache.keys().next().value as number);
    tokenCache.set(d, tokens);
    return tokens;
  };

  return {
    search(query, opts = {}) {
      const limit = opts.limit ?? 10;
      const depth = opts.rerankDepth ?? DEFAULT_RERANK;
      const { terms, phrases } = parseQuery(query, tokenizer);
      if (terms.length === 0 && phrases.length === 0) return [];

      // Pass 1: presence-based BM25 (idf only) over the document-level postings.
      const scores = new Float64Array(N);
      const df = new Map<string, number>();
      for (const term of terms) {
        const ids = reader.postings(term);
        if (!ids) continue;
        df.set(term, ids.length);
        const idf = Math.log(1 + (N - ids.length + 0.5) / (ids.length + 0.5));
        for (const d of ids) scores[d] += idf;
      }
      let candidates: number[] = [];
      for (let d = 0; d < N; d++) if (scores[d] > 0) candidates.push(d);
      candidates.sort((a, b) => scores[b] - scores[a]);

      const hasText = (reader.flags & 1) !== 0;
      const poolSize = hasText ? Math.min(candidates.length, Math.max(limit * 4, depth)) : limit;
      const pool = candidates.slice(0, poolSize);

      // Pass 2: real term frequencies, phrase check and proximity all need the
      // text, and the tokenizer keeps query and document tokens comparable.
      const scored: Array<{ doc: number; score: number }> = [];
      for (const d of pool) {
        if (!hasText) {
          scored.push({ doc: d, score: scores[d] });
          continue;
        }
        const tokens = tokensOf(d);
        if (phrases.length > 0 && !phrases.every((p) => containsSequence(tokens, p))) continue;
        const dl = tokens.length || 1;
        let score = 0;
        for (const term of terms) {
          let tf = 0;
          for (const t of tokens) if (t === term) tf++;
          if (!tf) continue;
          const n = df.get(term) ?? N;
          const idf = Math.log(1 + (N - n + 0.5) / (n + 0.5));
          score += idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + (B * dl) / avg)));
        }
        if (opts.proximity && terms.length > 1) {
          const span = minSpan(tokens, terms);
          if (span !== null) score *= 1 + 2 / span;
        }
        scored.push({ doc: d, score });
      }
      scored.sort((a, b) => b.score - a.score);
      if (scored.length >= limit) {
        return scored.slice(0, limit).map(toResult);
      }
      return scored.map(toResult);

      function toResult({ doc: d, score }: { doc: number; score: number }): SearchResult {
        const meta = reader.doc(d);
        return {
          url: meta.url,
          title: meta.title,
          lang: meta.lang,
          score,
          excerpt: hasText ? makeExcerpt(reader.text(d), terms, phrases) : "",
        };
      }
    },
  };
}

function parseQuery(query: string, tokenizer: Tokenizer): { terms: string[]; phrases: string[][] } {
  const terms: string[] = [];
  const phrases: string[][] = [];
  const re = /"([^"]+)"|(\S+)/g;
  for (const m of query.matchAll(re)) {
    if (m[1]) {
      const toks = tokenizer.tokenize(m[1]);
      if (toks.length > 0) phrases.push(toks);
      for (const t of toks) terms.push(t);
    } else if (m[2]) {
      for (const t of tokenizer.tokenize(m[2])) terms.push(t);
    }
  }
  return { terms: [...new Set(terms)], phrases };
}

/** Tokenizer-agnostic phrase check: compare on a normalized, space-joined form. */
function normalizeText(s: string): string {
  return s.normalize("NFKC").toLowerCase();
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
  type Item = { pos: number; tag: number };
  const items: Item[] = [];
  const index = new Map(terms.map((t, i) => [t, i]));
  tokens.forEach((t, i) => {
    const tag = index.get(t);
    if (tag !== undefined) items.push({ pos: i, tag });
  });
  if (items.length < terms.length) return null;
  const count = new Map<number, number>();
  let have = 0;
  let best = Infinity;
  let left = 0;
  for (let right = 0; right < items.length; right++) {
    const c = (count.get(items[right].tag) ?? 0) + 1;
    count.set(items[right].tag, c);
    if (c === 1) have++;
    while (have === terms.length) {
      best = Math.min(best, items[right].pos - items[left].pos + 1);
      const lt = items[left].tag;
      const lc = (count.get(lt) ?? 0) - 1;
      count.set(lt, lc);
      if (lc === 0) have--;
      left++;
    }
  }
  return Number.isFinite(best) ? best : null;
}

function makeExcerpt(text: string, terms: string[], phrases: string[][]): string {
  const needles = [...phrases.map((p) => p.join(" ")), ...terms].filter(Boolean);
  const hay = normalizeText(text);
  let at = -1;
  for (const n of needles) {
    const i = hay.indexOf(n);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const from = Math.max(0, at - EXCERPT_BEFORE);
  const to = Math.min(text.length, Math.max(0, at) + EXCERPT_AFTER);
  const slice = text.slice(from, to).trim();
  const escaped = escapeHtml(slice);
  const marked = escaped.replace(
    new RegExp(`(${needles.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi"),
    "<mark>$1</mark>",
  );
  return (from > 0 ? "…" : "") + marked + (to < text.length ? "…" : "");
}
