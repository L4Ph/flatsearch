import { a as SearchResult } from "./runtime-4fdce966.mjs";
import { n as Reader } from "./format-25361bb2.mjs";
interface UseSearchOptions {
  /** Artifact URL. Ignored when `reader` is given. */
  index?: string;
  /** A preloaded reader. Memoise it, or pass `index` instead. */
  reader?: Reader;
  limit?: number;
}
interface UseSearchState {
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
 *   const { results, loading } = useSearch(query, { index: "/flatsearch.index" });
 */
export declare function useSearch(query: string, opts?: UseSearchOptions): UseSearchState;
export interface SearchBoxProps extends UseSearchOptions {
  placeholder?: string;
  className?: string;
  /** Called instead of navigating when a result is chosen. */
  onSelect?(result: SearchResult): void;
}
/**
 * The one-liner. It renders the same markup and class names as the DOM widget,
 * so the stylesheet only exists once and a site can mix both.
 */
export declare function SearchBox({ index, reader, limit, placeholder, className, onSelect }: SearchBoxProps): import("react").JSX.Element;
export type { UseSearchOptions, UseSearchState };