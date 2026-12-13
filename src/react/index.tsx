import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { SearchResult } from "../runtime.ts";
import { DEFAULT_MESSAGES, ensureStyle, step, type WidgetMessages } from "./shared.ts";
import { useSearch, type UseSearchOptions } from "./use-search.ts";

export { useSearch, type UseSearchOptions, type UseSearchState } from "./use-search.ts";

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
export function SearchBox({
  index,
  reader,
  limit,
  lang,
  placeholder,
  className,
  onSelect,
  messages: overrides,
}: SearchBoxProps) {
  const messages = { ...DEFAULT_MESSAGES, ...overrides };
  // The field shows `draft`; only a committed value reaches the hook, so an
  // IME composition never searches the kana that is still being converted.
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const composing = useRef(false);
  const [active, setActive] = useState(-1);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const { results, loading, error } = useSearch(query, { index, reader, limit, lang });

  useEffect(() => {
    const node = rootRef.current;
    if (node) ensureStyle(node.ownerDocument);
  }, []);

  const listId = `${id}-list`;
  const statusId = `${id}-status`;
  const shown = open && results.length > 0;
  const status = error
    ? messages.error
    : loading
      ? messages.loading
      : query.trim() === ""
        ? ""
        : results.length > 0
          ? messages.count(results.length)
          : messages.noResults;

  const choose = (hit: SearchResult) => {
    setOpen(false);
    onSelect?.(hit);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Safari sends the Enter that commits a conversion with isComposing false.
    // oxlint-disable-next-line typescript/no-deprecated -- keyCode 229 is the only signal Safari gives
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(step(active, results.length, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(step(active, results.length, -1));
    } else if (event.key === "Enter") {
      const hit = results[active];
      if (hit === undefined) return;
      event.preventDefault();
      if (onSelect) choose(hit);
      else window.location.assign(hit.url);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={className === undefined ? "tpf" : `tpf ${className}`}>
      <input
        className="tpf-input"
        type="search"
        value={draft}
        placeholder={placeholder ?? messages.placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={shown}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-describedby={statusId}
        aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
        onChange={(event) => {
          const value = event.target.value;
          setDraft(value);
          setOpen(true);
          setActive(-1);
          if (!composing.current) setQuery(value);
        }}
        onCompositionStart={() => {
          composing.current = true;
        }}
        onCompositionEnd={(event) => {
          composing.current = false;
          const value = event.currentTarget.value;
          setDraft(value);
          setQuery(value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
        onKeyDown={onKeyDown}
      />
      <ul className="tpf-list" id={listId} role="listbox" hidden={!shown}>
        {results.map((hit, position) => (
          <li
            key={hit.url}
            id={`${id}-opt-${position}`}
            className="tpf-option"
            role="option"
            aria-selected={position === active}
          >
            <a
              href={hit.url}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onClick={(event) => {
                if (onSelect) event.preventDefault();
                choose(hit);
              }}
            >
              <span className="tpf-title">{hit.title === "" ? hit.url : hit.title}</span>
              {/* excerpt is escaped by the search layer and only contains <mark> */}
              <span className="tpf-excerpt" dangerouslySetInnerHTML={{ __html: hit.excerpt }} />
            </a>
          </li>
        ))}
      </ul>
      <p className="tpf-status" id={statusId} role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
