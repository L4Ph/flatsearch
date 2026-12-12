import { n as Reader } from "./format-25361bb2.mjs";
import { a as SearchResult } from "./runtime-4fdce966.mjs";
export interface MountOptions {
  /** Artifact URL. Ignored when `reader` is given. */
  index?: string;
  /** A preloaded reader, to skip the fetch entirely. */
  reader?: Reader;
  placeholder?: string;
  limit?: number;
  /** Characters required before searching. */
  minLength?: number;
  debounceMs?: number;
  /** Called when a result is chosen instead of navigating. */
  onSelect?(result: SearchResult): void;
}
export interface SearchWidget {
  destroy(): void;
  focus(): void;
}
/**
 * A deliberately small reference UI. It exists to show the accessible
 * wiring — combobox semantics, aria-activedescendant, live result counts —
 * not to be a design system. Anything visual is a CSS custom property.
 */
export declare function mountSearch(container: Element, opts?: MountOptions): SearchWidget;