import { test, expect } from "vite-plus/test";
import { htmlToText } from "../src/host/corpus.ts";

test("corpus: chrome is stripped, content survives", () => {
  const html = `
    <body><nav>menu</nav>
      <main><article>
        <nav>breadcrumb</nav>
        <h1>Title</h1>
        <div data-flatsearch-ignore><span>tag</span> <a>Markdown</a></div>
        <p>Body text &amp; entities.</p>
        <aside>toc</aside>
        <footer>foot</footer>
      </article></main>
    </body>`;
  const text = htmlToText(html);
  expect(text).toContain("Title");
  expect(text).toContain("Body text & entities.");
  expect(text).not.toContain("menu");
  expect(text).not.toContain("breadcrumb");
  expect(text).not.toContain("Markdown");
  expect(text).not.toContain("toc");
  expect(text).not.toContain("foot");
});

test("corpus: the pagefind marker is accepted too", () => {
  const text = htmlToText(`<main><p>keep</p><div data-pagefind-ignore>drop</div></main>`);
  expect(text).toContain("keep");
  expect(text).not.toContain("drop");
});

test("corpus: entities and whitespace are normalised", () => {
  expect(htmlToText("<p>a&nbsp;&#65;&#x42;</p>")).toBe("a AB");
});
