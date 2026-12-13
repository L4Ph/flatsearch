import { useEffect, useMemo, useState } from "react";
import { n as loadIndex, r as createSearch } from "../runtime-a6656a7f.mjs";
// src/react/use-search.ts
/**
* React binding over the headless core. There is no component to fight with:
* you own the markup, this only owns "fetch the index once" and "run a query
* when the string changes".
*
*   const { results, loading } = useSearch(query, { index: "/flatsearch.index.json" });
*/
function useSearch(query, opts = {}) {
	const { index, reader: provided, limit = 10, lang } = opts;
	const [reader, setReader] = useState(provided ?? null);
	const [results, setResults] = useState([]);
	const [error, setError] = useState(null);
	useEffect(() => {
		let alive = true;
		if (provided) setReader(provided);
		else if (index !== void 0) loadIndex(index).then((loaded) => {
			if (alive) setReader(loaded);
			return loaded;
		}).catch((cause) => {
			if (alive) setError(cause instanceof Error ? cause : new Error(String(cause)));
		});
		return () => {
			alive = false;
		};
	}, [index, provided]);
	const search = useMemo(() => reader === null ? null : createSearch(reader), [reader]);
	const langKey = Array.isArray(lang) ? lang.join(",") : lang ?? "";
	useEffect(() => {
		const trimmed = query.trim();
		const wanted = langKey === "" ? void 0 : langKey.split(",");
		setResults(search === null || trimmed === "" ? [] : search.search(trimmed, {
			limit,
			...wanted === void 0 ? {} : { lang: wanted }
		}));
	}, [
		search,
		query,
		limit,
		langKey
	]);
	return {
		results,
		loading: reader === null && error === null && index !== void 0,
		error
	};
}
export { useSearch };

//# sourceMappingURL=headless.mjs.map