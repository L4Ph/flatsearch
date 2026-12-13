import { a as SearchResult } from "./runtime-ee3c85ff.mjs";
import { UseSearchOptions, UseSearchState, useSearch } from "./react/headless.mjs";
interface WidgetMessages {
  placeholder: string;
  loading: string;
  noResults: string;
  error: string;
  count(n: number): string;
}
export interface SearchBoxProps extends UseSearchOptions {
  placeholder?: string;
  className?: string;
  /** Called instead of navigating when a result is chosen. */
  onSelect?(result: SearchResult): void;
  /** Override the built-in English strings. */
  messages?: Partial<WidgetMessages>;
}
/**
 * The one-liner. It renders the same markup and class names as the DOM widget,
 * so the stylesheet only exists once and a site can mix both.
 */
export declare function SearchBox({ index, reader, limit, lang, placeholder, className, onSelect, messages: overrides }: SearchBoxProps): import("react").JSX.Element;
export { type UseSearchOptions, type UseSearchState, useSearch };