import { useEffect, useId, useRef, useState } from "react";
import { useSearch } from "./react/headless.mjs";
import { jsx, jsxs } from "react/jsx-runtime";
// src/react/shared.ts
/**
* Markup contract and strings for the React component. The class names are the
* public styling surface, so they are deliberately plain.
*/
const WIDGET_STYLE = `
.tpf{position:relative}
.tpf-input{box-sizing:border-box;width:100%;padding:.5rem .7rem;font:inherit;color:inherit;background:var(--tpf-input-bg,#fff);border:1px solid var(--tpf-border,#c9ced6);border-radius:6px}
.tpf-list{position:absolute;z-index:10;left:0;right:0;margin:.25rem 0 0;padding:.25rem;list-style:none;background:var(--tpf-bg,#fff);border:1px solid var(--tpf-border,#c9ced6);border-radius:6px;box-shadow:0 6px 20px rgb(0 0 0/.12);max-height:60vh;overflow:auto}
.tpf-list:empty{display:none}
.tpf-option a{display:block;padding:.45rem .55rem;border-radius:4px;color:inherit;text-decoration:none}
.tpf-option[aria-selected=true] a{background:var(--tpf-highlight,#e8eefc)}
.tpf-title{display:block;font-weight:600}
.tpf-excerpt{display:block;font-size:.9em;opacity:.75}
.tpf-status{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.tpf mark{background:var(--tpf-mark,#ffe27a);color:inherit}
`;
let injected = false;
/** Injects the stylesheet once per document. */
function ensureStyle(doc) {
	if (injected) return;
	injected = true;
	const style = doc.createElement("style");
	style.dataset.flatsearch = "";
	style.textContent = WIDGET_STYLE;
	doc.head.append(style);
}
/** Wraps around the result list for arrow keys. */
function step(current, length, delta) {
	if (length === 0) return -1;
	return (current + delta + length) % length;
}
const DEFAULT_MESSAGES = {
	placeholder: "Search",
	loading: "Loading",
	noResults: "No results",
	error: "Search unavailable",
	count: (n) => `${n} result${n === 1 ? "" : "s"}`
};
// src/react/index.tsx
/**
* The one-liner. It renders the same markup and class names as the DOM widget,
* so the stylesheet only exists once and a site can mix both.
*/
function SearchBox({ index, reader, limit, lang, placeholder, className, onSelect, messages: overrides }) {
	const messages = {
		...DEFAULT_MESSAGES,
		...overrides
	};
	const [draft, setDraft] = useState("");
	const [query, setQuery] = useState("");
	const composing = useRef(false);
	const [active, setActive] = useState(-1);
	const [open, setOpen] = useState(false);
	const rootRef = useRef(null);
	const id = useId();
	const { results, loading, error } = useSearch(query, {
		index,
		reader,
		limit,
		lang
	});
	useEffect(() => {
		const node = rootRef.current;
		if (node) ensureStyle(node.ownerDocument);
	}, []);
	const listId = `${id}-list`;
	const statusId = `${id}-status`;
	const shown = open && results.length > 0;
	const status = error ? messages.error : loading ? messages.loading : query.trim() === "" ? "" : results.length > 0 ? messages.count(results.length) : messages.noResults;
	const choose = (hit) => {
		setOpen(false);
		onSelect?.(hit);
	};
	const onKeyDown = (event) => {
		if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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
				value: draft,
				placeholder: placeholder ?? messages.placeholder,
				autoComplete: "off",
				role: "combobox",
				"aria-expanded": shown,
				"aria-controls": listId,
				"aria-autocomplete": "list",
				"aria-describedby": statusId,
				"aria-activedescendant": active >= 0 ? `${id}-opt-${active}` : void 0,
				onChange: (event) => {
					const value = event.target.value;
					setDraft(value);
					setOpen(true);
					setActive(-1);
					if (!composing.current) setQuery(value);
				},
				onCompositionStart: () => {
					composing.current = true;
				},
				onCompositionEnd: (event) => {
					composing.current = false;
					const value = event.currentTarget.value;
					setDraft(value);
					setQuery(value);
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