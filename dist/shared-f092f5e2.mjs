// src/ui/shared.ts
/** Styles shared by the DOM widget and the React component. */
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
/** Injects the widget stylesheet once per document. */
function ensureStyle(doc) {
	if (injected || doc.querySelector("style[data-flatsearch]")) {
		injected = true;
		return;
	}
	injected = true;
	const style = doc.createElement("style");
	style.dataset.flatsearch = "";
	style.textContent = WIDGET_STYLE;
	doc.head.append(style);
}
/** Wraps around the option list for arrow keys. */
function step(current, length, delta) {
	if (length === 0) return -1;
	return (current + delta + length) % length;
}
export { step as n, ensureStyle as t };

//# sourceMappingURL=shared-f092f5e2.mjs.map