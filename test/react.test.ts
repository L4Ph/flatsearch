// @vitest-environment happy-dom
import { test, expect } from "vite-plus/test";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { SearchBox, useSearch } from "../src/react/index.tsx";
import { buildAndOpen } from "../src/core/build.ts";
import type { Doc } from "../src/core/doc.ts";
import type { Reader } from "../src/core/format.ts";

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

declare global {
  // React's act() only flushes when it knows it is in a test environment.
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Probe(props: { reader: Reader; query: string }): ReactElement {
  const { results } = useSearch(props.query, { reader: props.reader });
  return createElement(
    "ul",
    null,
    results.map((hit) => createElement("li", { key: hit.url }, hit.title)),
  );
}

test("react: useSearch reruns when the query changes", () => {
  const { reader } = buildAndOpen(DOCS);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  const render = (query: string) => {
    act(() => {
      root.render(createElement(Probe, { reader, query }));
    });
  };

  render("チケット");
  expect(host.textContent).toContain("チケットと料金");
  expect(host.textContent).not.toContain("解約の手順");

  render("解約");
  expect(host.textContent).toContain("解約の手順");

  act(() => {
    root.unmount();
  });
});

test("react: SearchBox renders results and handles keyboard", () => {
  const { reader } = buildAndOpen(DOCS);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  act(() => {
    root.render(createElement(SearchBox, { reader, placeholder: "検索" }));
  });

  const input = host.querySelector("input");
  if (!(input instanceof HTMLInputElement)) throw new TypeError("no input");
  act(() => {
    // React's value tracker ignores a plain property write; go through the
    // native setter so the change is seen.
    // oxlint-disable-next-line typescript/unbound-method -- the native setter is the point
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "チケット");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const list = host.querySelector("ul");
  if (!(list instanceof HTMLUListElement)) throw new TypeError("no list");
  expect(list.innerHTML).toContain("チケットと料金");
  expect(host.querySelector("[role=status]")?.textContent).toContain("result");

  act(() => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  expect(input.getAttribute("aria-activedescendant")).toBeTruthy();

  act(() => {
    root.unmount();
  });
});

test("react: an IME composition does not search the kana", () => {
  const { reader } = buildAndOpen(DOCS);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => {
    root.render(createElement(SearchBox, { reader }));
  });

  const input = host.querySelector("input");
  if (!(input instanceof HTMLInputElement)) throw new TypeError("no input");
  // oxlint-disable-next-line typescript/unbound-method -- the native setter is the point
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  const list = host.querySelector("ul");
  if (!(list instanceof HTMLUListElement)) throw new TypeError("no list");

  act(() => {
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
  });
  act(() => {
    setter?.call(input, "ちけっと");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(list.innerHTML).toBe("");

  act(() => {
    setter?.call(input, "チケット");
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
  });
  expect(list.innerHTML).toContain("チケットと料金");

  act(() => {
    root.unmount();
  });
});
