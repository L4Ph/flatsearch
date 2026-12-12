import { a as SearchResult } from "./runtime-4fdce966.mjs";
import { UseSearchOptions, UseSearchState, useSearch } from "./react/headless.mjs";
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
export { type UseSearchOptions, type UseSearchState, useSearch };