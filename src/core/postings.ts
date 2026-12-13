import type { Doc } from "./doc.ts";

export interface DocPosting {
  /** Document index. */
  doc: number;
  /** Token offsets within the document, ascending. */
  positions: number[];
}

export interface TermPostings {
  term: string;
  postings: DocPosting[];
}

export interface Postings {
  docs: Doc[];
  terms: TermPostings[];
  occurrences: number;
  vocabularySize: number;
  /** Token count per document, used as the position-space bound. */
  docLengths: number[];
}

export interface Tokenizer {
  id: string;
  tokenize(text: string): string[];
}

const IGNORED = new Set([
  "の",
  "を",
  "に",
  "が",
  "は",
  "で",
  "と",
  "も",
  "や",
  "へ",
  "から",
  "まで",
]);

/** ICU word segmentation. Requires full-icu (Node ships it since 13). */
export function icuTokenizer(opts: { dropParticles?: boolean } = {}): Tokenizer {
  const seg = new Intl.Segmenter("ja", { granularity: "word" });
  return {
    id: "icu",
    tokenize(text) {
      const out: string[] = [];
      for (const s of seg.segment(text)) {
        if (s.isWordLike !== true) continue;
        if (opts.dropParticles === true && IGNORED.has(s.segment)) continue;
        const token = s.segment.normalize("NFKC").toLowerCase();
        // A lone kana is grammar, not content: "制作す" must search for 制作,
        // not let す (which appears in almost every Japanese sentence) decide
        // the ranking. A lone kanji stays, because 絵 or 線 are real queries.
        if (token.length === 1 && /[\u3040-\u30FF]/u.test(token)) continue;
        out.push(token);
      }
      return out;
    },
  };
}

/**
 * Character-class runs: CJK runs become overlapping bigrams, latin/digit runs
 * stay whole. Works without ICU and never requires build/runtime agreement.
 */
const CJK = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
const isCJK = (c: string): boolean => CJK.test(c);

export function bigramTokenizer(): Tokenizer {
  return {
    id: "bigram",
    tokenize(text) {
      const s = text
        .normalize("NFKC")
        .toLowerCase()
        .replaceAll(/[\u30A1-\u30F6]/gu, (c) =>
          String.fromCodePoint((c.codePointAt(0) ?? 0) - 0x60),
        );
      const out: string[] = [];
      let i = 0;
      while (i < s.length) {
        const c = s[i];
        if (isCJK(c)) {
          let j = i;
          while (j < s.length && isCJK(s[j])) j++;
          const run = s.slice(i, j);
          if (run.length === 1) out.push(run);
          else for (let k = 0; k < run.length - 1; k++) out.push(run.slice(k, k + 2));
          i = j;
          continue;
        }
        if (/[a-z0-9]/u.test(c)) {
          let j = i;
          while (j < s.length && /[a-z0-9_+#.-]/u.test(s[j])) j++;
          out.push(s.slice(i, j));
          i = j;
          continue;
        }
        i++;
      }
      return out;
    },
  };
}

export function buildPostings(docs: Doc[], tokenizer: Tokenizer): Postings {
  const byTerm = new Map<string, Map<number, number[]>>();
  const docLengths: number[] = [];
  let occurrences = 0;
  docs.forEach((d, docId) => {
    let pos = 0;
    for (const term of tokenizer.tokenize(d.text)) {
      if (term.length === 0) continue;
      pos++;
      let m = byTerm.get(term);
      if (!m) {
        m = new Map();
        byTerm.set(term, m);
      }
      let list = m.get(docId);
      if (!list) m.set(docId, (list = []));
      list.push(pos);
      occurrences++;
    }
    docLengths.push(pos);
  });
  const terms = [...byTerm.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([term, m]) => ({
      term,
      postings: [...m.entries()]
        .toSorted(([a], [b]) => a - b)
        .map(([doc, positions]) => ({ doc, positions })),
    }));
  return { docs, terms, occurrences, vocabularySize: terms.length, docLengths };
}
