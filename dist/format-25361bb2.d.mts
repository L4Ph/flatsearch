interface Tokenizer {
  id: string;
  tokenize(text: string): string[];
}
/** ICU word segmentation. Requires full-icu (Node ships it since 13). */
declare function icuTokenizer(opts?: {
  dropParticles?: boolean;
}): Tokenizer;
declare function bigramTokenizer(): Tokenizer;
declare const Flag: {
  readonly hasText: 1;
  readonly hasPositions: 2;
};
interface Reader {
  readonly docCount: number;
  readonly termCount: number;
  readonly flags: number;
  readonly stats: Record<string, number>;
  postings(term: string): number[] | null;
  doc(i: number): {
    url: string;
    title: string;
    lang: string;
  };
  /** Token count of document i. */
  length(i: number): number;
  /** Mean token count across documents. */
  readonly avgLength: number;
  text(i: number): string;
  /** Terms in the dictionary that start with `prefix`, in term order. */
  termsWithPrefix(prefix: string, limit?: number): string[];
  /** Same as termsWithPrefix, kept for autocomplete callers. */
  completions(prefix: string, limit?: number): string[];
}
declare function openIndex(bytes: Uint8Array): Reader;
export { bigramTokenizer as a, Tokenizer as i, Reader as n, icuTokenizer as o, openIndex as r, Flag as t };