import { createSearch, loadIndex, type Reader, type SearchResult } from "../runtime.ts";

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

const STYLE = `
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

let styleInjected = false;
let widgetId = 0;

function ensureStyle(doc: Document) {
  if (styleInjected) return;
  styleInjected = true;
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.append(style);
}

/**
 * A deliberately small reference UI. It exists to show the accessible
 * wiring — combobox semantics, aria-activedescendant, live result counts —
 * not to be a design system. Anything visual is a CSS custom property.
 */
export function mountSearch(container: Element, opts: MountOptions = {}): SearchWidget {
  const doc = container.ownerDocument;
  ensureStyle(doc);
  const id = `tpf-${++widgetId}`;
  const listId = `${id}-list`;
  const statusId = `${id}-status`;

  const root = doc.createElement("div");
  root.className = "tpf";
  const input = doc.createElement("input");
  input.className = "tpf-input";
  input.type = "search";
  input.placeholder = opts.placeholder ?? "検索";
  input.autocomplete = "off";
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", listId);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-describedby", statusId);
  const list = doc.createElement("ul");
  list.className = "tpf-list";
  list.id = listId;
  list.setAttribute("role", "listbox");
  list.hidden = true;
  const status = doc.createElement("p");
  status.className = "tpf-status";
  status.id = statusId;
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  root.append(input, list, status);
  container.append(root);

  const limit = opts.limit ?? 8;
  const minLength = opts.minLength ?? 1;
  const debounceMs = opts.debounceMs ?? 120;

  let reader: Reader | null = opts.reader ?? null;
  let loading: Promise<Reader> | null = null;
  let results: SearchResult[] = [];
  let active = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;

  const read = (): Promise<Reader> => {
    if (reader) return Promise.resolve(reader);
    loading ??= loadIndex(opts.index ?? "/flatsearch.index").then((r) => (reader = r));
    return loading;
  };

  const close = () => {
    results = [];
    active = -1;
    list.replaceChildren();
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };

  const select = (index: number) => {
    if (results[index] === undefined) return;
    active = index;
    for (const [i, node] of [...list.children].entries()) {
      node.setAttribute("aria-selected", String(i === index));
    }
    input.setAttribute("aria-activedescendant", `${id}-opt-${index}`);
  };

  const render = (query: string, hits: SearchResult[]) => {
    results = hits;
    active = -1;
    list.replaceChildren();
    if (hits.length === 0) {
      status.textContent = query.trim() === "" ? "" : "該当なし";
      close();
      return;
    }
    for (const [index, hit] of hits.entries()) {
      const item = doc.createElement("li");
      item.className = "tpf-option";
      item.id = `${id}-opt-${index}`;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", "false");
      const link = doc.createElement("a");
      link.href = hit.url;
      // excerpt is escaped by the search layer and only contains <mark>.
      link.innerHTML = `<span class="tpf-title"></span><span class="tpf-excerpt">${hit.excerpt}</span>`;
      const title = link.querySelector(".tpf-title");
      if (title) title.textContent = hit.title || hit.url;
      link.addEventListener("click", (event) => {
        if (!opts.onSelect) return;
        event.preventDefault();
        opts.onSelect(hit);
      });
      item.append(link);
      list.append(item);
    }
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    status.textContent = `${hits.length} 件`;
  };

  const run = async (query: string) => {
    const mine = ++generation;
    if (query.trim().length < minLength) {
      close();
      status.textContent = "";
      return;
    }
    try {
      await read();
      if (mine !== generation) return;
      if (reader === null) return;
      render(query, createSearch(reader).search(query, { limit }));
    } catch {
      if (mine === generation) status.textContent = "検索を読み込めませんでした";
    }
  };

  const onInput = () => {
    clearTimeout(timer);
    const query = input.value;
    timer = setTimeout(() => void run(query), debounceMs);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (results.length > 0) select((active + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length > 0) select((active - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      const hit = results[active];
      if (hit === undefined) return;
      event.preventDefault();
      if (opts.onSelect) opts.onSelect(hit);
      else window.location.assign(hit.url);
    } else if (event.key === "Escape") {
      close();
    }
  };

  const onFocus = () => {
    void read();
  };
  const onBlur = () => {
    setTimeout(close, 120);
  };

  input.addEventListener("input", onInput);
  input.addEventListener("keydown", onKeyDown);
  input.addEventListener("focus", onFocus);
  input.addEventListener("blur", onBlur);

  return {
    focus: () => {
      input.focus();
    },
    destroy() {
      clearTimeout(timer);
      input.removeEventListener("input", onInput);
      input.removeEventListener("keydown", onKeyDown);
      input.removeEventListener("focus", onFocus);
      input.removeEventListener("blur", onBlur);
      root.remove();
      reader = null;
      loading = null;
    },
  };
}
