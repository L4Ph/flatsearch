// @vitest-environment happy-dom
import { test, expect } from "vite-plus/test";
import { buildAndOpen } from "../src/core/build.ts";
import { mountSearch } from "../src/ui/index.ts";
import type { Doc } from "../src/core/doc.ts";

const DOCS: Doc[] = [
  {
    url: "/a/",
    title: "チケットと料金",
    lang: "ja",
    text: "チケットの消費と有効期限について説明します。",
  },
  {
    url: "/b/",
    title: "解約の手順",
    lang: "ja",
    text: "プランの解約と支払い方法について説明します。",
  },
];

/** querySelector with a real type check, so no assertion is needed. */
function find<T extends Element>(root: ParentNode, selector: string, ctor: new () => T): T {
  const element = root.querySelector(selector);
  if (element instanceof ctor) return element;
  throw new Error(`missing <${selector}>`);
}

const tick = () =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, 10);
  });

function widget() {
  const { reader } = buildAndOpen(DOCS);
  const host = document.createElement("div");
  document.body.append(host);
  return { host, w: mountSearch(host, { reader, debounceMs: 0 }) };
}

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input"));
}

function press(input: HTMLInputElement, key: string) {
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
}

test("ui: renders results with marks and announces the count", async () => {
  const { host, w } = widget();
  const input = find(host, "input", HTMLInputElement);
  const list = find(host, "ul", HTMLUListElement);
  type(input, "チケット");
  await tick();
  expect(list.children.length).toBeGreaterThan(0);
  expect(list.innerHTML).toContain("<mark>");
  const status = find(host, "[role=status]", HTMLElement);
  expect(status.textContent).toContain("result");
  w.destroy();
});

test("ui: keyboard navigation selects and escape closes", async () => {
  const { host, w } = widget();
  const input = find(host, "input", HTMLInputElement);
  type(input, "説明");
  await tick();

  press(input, "ArrowDown");
  expect(input.getAttribute("aria-activedescendant")).toBeTruthy();
  expect(host.querySelector("[aria-selected=true]")).not.toBeNull();

  press(input, "Escape");
  expect(find(host, "ul", HTMLUListElement).hidden).toBe(true);
  w.destroy();
});

test("ui: destroy removes the widget", () => {
  const { host, w } = widget();
  expect(host.children.length).toBe(1);
  w.destroy();
  expect(host.children.length).toBe(0);
});

test("ui: empty query closes the list", async () => {
  const { host, w } = widget();
  const input = find(host, "input", HTMLInputElement);
  type(input, "");
  await tick();
  expect(find(host, "ul", HTMLUListElement).hidden).toBe(true);
  w.destroy();
});
