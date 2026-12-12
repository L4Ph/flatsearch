import { useEffect, useId, useMemo, useRef, useState } from "react";
import { n as step, t as ensureStyle } from "./shared-f092f5e2.mjs";
import { n as loadIndex, r as createSearch } from "./runtime-a6656a7f.mjs";
import { jsx, jsxs } from "react/jsx-runtime";
// src/react/use-search.ts
/**
* React binding over the headless core. There is no component to fight with:
* you own the markup, this only owns "fetch the index once" and "run a query
* when the string changes".
*
*   const { results, loading } = useSearch(query, { index: "/flatsearch.index" });
*/
function useSearch(query, opts = {}) {
	const { index, reader: provided, limit = 10 } = opts;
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
	useEffect(() => {
		const trimmed = query.trim();
		setResults(search === null || trimmed === "" ? [] : search.search(trimmed, { limit }));
	}, [
		search,
		query,
		limit
	]);
	return {
		results,
		loading: reader === null && error === null && index !== void 0,
		error
	};
}
// src/react/index.tsx
/**
* The one-liner. It renders the same markup and class names as the DOM widget,
* so the stylesheet only exists once and a site can mix both.
*/
function SearchBox({ index, reader, limit, placeholder = "検索", className, onSelect }) {
	const [query, setQuery] = useState("");
	const [active, setActive] = useState(-1);
	const [open, setOpen] = useState(false);
	const rootRef = useRef(null);
	const id = useId();
	const { results, loading, error } = useSearch(query, {
		index,
		reader,
		limit
	});
	useEffect(() => {
		const node = rootRef.current;
		if (node) ensureStyle(node.ownerDocument);
	}, []);
	const listId = `${id}-list`;
	const statusId = `${id}-status`;
	const shown = open && results.length > 0;
	const status = error ? "検索できませんでした" : loading ? "読み込み中" : query.trim() === "" ? "" : results.length > 0 ? `${results.length} 件` : "該当なし";
	const choose = (hit) => {
		setOpen(false);
		onSelect?.(hit);
	};
	const onKeyDown = (event) => {
		if (event.key === "ArrowDown") {
			event.preventDefault();
			setActive(step(active, results.length, 1));
		} else if (event.key === "ArrowUp") {
			event.preventDefault();
			setActive(step(active, results.length, -1));
		} else if (event.key === "Enter") {
			const hit = results[active];
			if (hit === void 0) return;
			event.preventDefault();
			if (onSelect) choose(hit);
			else window.location.assign(hit.url);
		} else if (event.key === "Escape") setOpen(false);
	};
	return /* @__PURE__ */ jsxs("div", {
		ref: rootRef,
		className: className === void 0 ? "tpf" : `tpf ${className}`,
		children: [
			/* @__PURE__ */ jsx("input", {
				className: "tpf-input",
				type: "search",
				value: query,
				placeholder,
				autoComplete: "off",
				role: "combobox",
				"aria-expanded": shown,
				"aria-controls": listId,
				"aria-autocomplete": "list",
				"aria-describedby": statusId,
				"aria-activedescendant": active >= 0 ? `${id}-opt-${active}` : void 0,
				onChange: (event) => {
					setQuery(event.target.value);
					setOpen(true);
					setActive(-1);
				},
				onFocus: () => {
					setOpen(true);
				},
				onBlur: () => {
					setOpen(false);
				},
				onKeyDown
			}),
			/* @__PURE__ */ jsx("ul", {
				className: "tpf-list",
				id: listId,
				role: "listbox",
				hidden: !shown,
				children: results.map((hit, position) => /* @__PURE__ */ jsx("li", {
					id: `${id}-opt-${position}`,
					className: "tpf-option",
					role: "option",
					"aria-selected": position === active,
					children: /* @__PURE__ */ jsxs("a", {
						href: hit.url,
						onMouseDown: (event) => {
							event.preventDefault();
						},
						onClick: (event) => {
							if (onSelect) event.preventDefault();
							choose(hit);
						},
						children: [/* @__PURE__ */ jsx("span", {
							className: "tpf-title",
							children: hit.title === "" ? hit.url : hit.title
						}), /* @__PURE__ */ jsx("span", {
							className: "tpf-excerpt",
							dangerouslySetInnerHTML: { __html: hit.excerpt }
						})]
					})
				}, hit.url))
			}),
			/* @__PURE__ */ jsx("p", {
				className: "tpf-status",
				id: statusId,
				role: "status",
				"aria-live": "polite",
				children: status
			})
		]
	});
}
export { SearchBox, useSearch };

//# sourceMappingURL=react.mjs.map