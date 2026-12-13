import { useEffect, useMemo, useState } from "react";
import { createSearch, loadIndex, type Reader, type SearchResult } from "../runtime.ts";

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
export function useSearch(query: string, opts: UseSearchOptions = {}): UseSearchState {
  const { index, reader: provided, limit = 10, lang } = opts;
  const [reader, setReader] = useState<Reader | null>(provided ?? null);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    let alive = true;
    if (provided) {
      setReader(provided);
    } else if (index !== undefined) {
      loadIndex(index)
        .then((loaded) => {
          if (alive) setReader(loaded);
          return loaded;
        })
        .catch((cause: unknown) => {
          if (alive) setError(cause instanceof Error ? cause : new Error(String(cause)));
        });
    }
    return () => {
      alive = false;
    };
  }, [index, provided]);

  const search = useMemo(() => (reader === null ? null : createSearch(reader)), [reader]);

  // Arrays change identity on every render, so depend on a stable key.
  const langKey = Array.isArray(lang) ? lang.join(",") : (lang ?? "");
  useEffect(() => {
    const trimmed = query.trim();
    const wanted = langKey === "" ? undefined : langKey.split(",");
    setResults(
      search === null || trimmed === ""
        ? []
        : search.search(trimmed, { limit, ...(wanted === undefined ? {} : { lang: wanted }) }),
    );
  }, [search, query, limit, langKey]);

  return {
    results,
    loading: reader === null && error === null && index !== undefined,
    error,
  };
}
