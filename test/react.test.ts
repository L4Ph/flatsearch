// @vitest-environment happy-dom
import { test, expect } from "vite-plus/test";
import { act, createElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { useSearch } from "../src/react/index.ts";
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
