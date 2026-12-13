import { n as Reader } from "../format-cfb89e40.mjs";
import { a as SearchResult } from "../runtime-ee3c85ff.mjs";
export interface UseSearchOptions {
  /** Artifact URL. Ignored when `reader` is given. */
  index?: string;
  /** A preloaded reader. Memoise it, or pass `index` instead. */
  reader?: Reader;
  limit?: number;
  /** Keep only documents with this `<html lang>`; arrays are ORed. */
  lang?: string | string[];
}
export interface UseSearchState {
  results: SearchResult[];
  /** True while the artifact is being fetched. */
  loading: boolean;
  error: Error | null;
}
/**
 * React binding over the headless core. There is no component to fight with:
 * you own the markup, this only owns "fetch the index once" and "run a query
 * when the string changes".
 *
 *   const { results, loading } = useSearch(query, { index: "/flatsearch.index.json" });
 */
export declare function useSearch(query: string, opts?: UseSearchOptions): UseSearchState;