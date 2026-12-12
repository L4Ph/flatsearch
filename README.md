# yet-another-pagefind

静的サイトの全文検索。ビルド時に索引を作り、ブラウザでは数 KB のランタイムで動く。

```
site.index  311.8 KB raw -> 80.4 KB on the wire (HTTP Content-Encoding: br)
            149 pages, 4 languages, 4,917 terms
```

Pagefind との比較（同じサイト・同じ `<main>` 抽出）:

|            |                         Pagefind 1.6.0 |               これ |
| ---------- | -------------------------------------: | -----------------: |
| 転送量     |                                 474 KB |        **80.4 KB** |
| 初回ロード | 4段（entry → wasm → chunk → fragment） |            **1段** |
| 実行時     |                  wasm 55 KB + js 12 KB | 数 KB（wasm なし） |
| ビルド     |           13.5 MB のネイティブバイナリ |          Node のみ |

## インストールと設定

```ts
// vite.config.ts
import { flatsearch } from "yet-another-pagefind/vite";
export default { plugins: [flatsearch()] };
```

```js
// astro.config.mjs
import { flatsearch } from "yet-another-pagefind/astro";
export default { integrations: [flatsearch()] };
```

```ts
// rsbuild.config.ts
import { pluginTinypagefind } from "yet-another-pagefind/rsbuild";
export default { plugins: [pluginTinypagefind()] };
```

ビルド後に `ya-pagefind.index` が出力ディレクトリに書き出される。

オプション: `outFile` / `text`（既定 true）/ `positions`（既定 false）/ `pregzip`（`.gz` も吐く）/ `silent`。

## クライアント

```ts
import { loadIndex, createSearch } from "yet-another-pagefind";

const reader = await loadIndex("/ya-pagefind.index");
const search = createSearch(reader);

search.search("チケット 消費", { limit: 10 });
search.search('"ログイン 画面"'); // フレーズ
search.search("解約", { proximity: true }); // 近接ブースト
```

## 使い方の3段階

コアは headless。`search()` がプレーンなオブジェクトを返すので、描画は呼ぶ側の自由。

### 1. headless（追加 0 kB）

```ts
import { loadIndex, createSearch } from "yet-another-pagefind";

const search = createSearch(await loadIndex("/ya-pagefind.index"));
const hits = search.search("チケット 消費", { limit: 10 });
// [{ url, title, lang, score, excerpt: "…<mark>チケット</mark>…" }]
```

### 2. React（+2.6 kB）

コンポーネントが1行:

```tsx
import { SearchBox } from "flatsearch/react";

<SearchBox index="/flatsearch.index" placeholder="検索" />;
```

マークアップを自分で書きたいときは **headless エントリ**のフック:

```tsx
import { useSearch } from "flatsearch/react/headless";

function Results({ query }: { query: string }) {
  const { results, loading, error } = useSearch(query, { index: "/flatsearch.index" });
  if (loading) return <p>読み込み中…</p>;
  if (error) return <p>検索できません</p>;
  return (
    <ul>
      {results.map((hit) => (
        <li key={hit.url}>
          <a href={hit.url}>{hit.title}</a>
          <span dangerouslySetInnerHTML={{ __html: hit.excerpt }} />
        </li>
      ))}
    </ul>
  );
}
```

`react` は **optional な peer dependency**。React を要求されるのは
`flatsearch/react` か `flatsearch/react/headless` を import した人だけ。

エントリを分けているのは、コンポーネントが `react/jsx-runtime` を引き込むから。
`SearchBox` を使わない人がフックだけ欲しいときに、JSX ランタイムを巻き添えにしない。

| import                            |                                        増えるサイズ（core 比） |
| --------------------------------- | -------------------------------------------------------------: |
| `flatsearch/react/headless`       |                                                    **+0.3 kB** |
| `flatsearch/react`（`SearchBox`） | +1.5 kB（+ React の JSX ランタイム。React アプリなら既にある） |
| `flatsearch/ui`（素の DOM）       |                                                        +1.8 kB |

`SearchBox` と `/ui` は同じ CSS クラスとスタイルシートを共有するので、
同じサイトで混ぜても崩れない。

### 3. DOM widget（+2.2 kB）

**アクセシビリティの参照実装**として別エントリに置いている。インポートした人だけが払う。

```ts
import { mountSearch } from "yet-another-pagefind/ui";

mountSearch(document.querySelector("#search"), {
  index: "/ya-pagefind.index",
  placeholder: "検索",
  onSelect: (hit) => console.log(hit.url),
});
```

combobox セマンティクス、`aria-activedescendant`、`aria-live` の件数通知、
↑↓/Enter/Esc、デバウンス、フォーカス時の先読みまで入っている。
見た目は CSS カスタムプロパティ（`--tpf-bg` / `--tpf-border` / `--tpf-highlight` /
`--tpf-mark` / `--tpf-input-bg`）で差し替える。

## 設計

- **本文を同梱する。** 位置情報を持たない。フレーズ検証・ハイライト・近接ランキングは
  すべて本文から計算する（6 ms 以内）
- **索引は非圧縮で置き、転送層に圧縮させる。** セクション別 brotli（82.5 KB）より
  ファイル全体を HTTP で brotli したほうが小さく（80.4 KB）、ランタイムから
  展開コードが消える。圧縮しないホスト向けに `.gz` を吐けて、その場合は
  `DecompressionStream` で展開する（クライアントに展開器を同梱しない）
- **辞書は path-decomposed trie。** front-coding、DAWG、5種の整数符号化を測って最良
- **ポスティングは varint 差分。** tf は持たない（本文から数え直す）

位置情報は「本文を同梱しない」アーキテクチャでのみ価値がある。この規模では
38 KB の純損失（[RESULTS.md](./RESULTS.md) の⑧〜⑩）。

## ファイル形式

```
[header 120 B][section 0][section 1]…

header: magic "TPF1" | version | flags | docCount | termCount | section table (8 slots)
```

| section    | 中身                                   |
| ---------- | -------------------------------------- |
| dict       | path-decomposed trie                   |
| postings   | doc-id の varint 差分                  |
| postingLen | 語ごとの長さ（前方和でオフセット解決） |
| meta       | URL・タイトル・言語・文書長（列指向）  |
| text       | 文書長 + UTF-8                         |

## パッケージサイズ

```
dist/index.mjs + 共有チャンク
  23.6 kB raw / 8.4 kB gzip
dist/ui.mjs を足すと
  29.7 kB raw / 10.6 kB gzip
```

|                                        |                                        サイズ |
| -------------------------------------- | --------------------------------------------: |
| ブラウザ用ランタイム（全体）           |                               **8.3 kB gzip** |
| ビルド用アダプタ（vite/astro/rsbuild） |                                       +2.4 kB |
| npm tarball                            | 37.7 kB（unpacked 121 kB、大半は source map） |
| **実行時の依存パッケージ**             |                                         **0** |
| ビルド環境の node_modules              |  170 MB（vite-plus とそのネイティブバイナリ） |

`core/pdt.ts` を **読み込み側（pdt-read.ts）と書き込み側（pdt-write.ts）に分割**している。
共有チャンクにビルダーが混ざると、ブラウザが使わない `pack`/`serialize` まで
ダウンロードすることになる（分割前は 25.5 kB、分割後 23.4 kB）。

## 構成

```
src/
  runtime.ts        ブラウザのエントリ（node ビルトインなし）
  core/             共通コア
    format.ts       バイナリ形式（読み書き）
    write.ts        索引の書き出し
    pdt-read.ts     path-decomposed trie（読み込み）
    pdt-write.ts    path-decomposed trie（構築）
    bits.ts         ビット入出力
    varint.ts       LEB128 とビット幅
    postings.ts     トークナイザと転置索引
    build.ts        索引ビルダー
    search.ts       BM25・フレーズ・近接・抜粋
  ui/               参照 DOM ウィジェット（+2.6 kB）
  react/            SearchBox と headless な useSearch（react は optional peer）
  host/             ビルドマシンでのみ動く
    corpus.ts       HTML 抽出
    emit.ts         索引の書き出し
    vite.ts / astro.ts / rsbuild.ts
research/          計測スクリプトと、測って採用しなかった実装
test/              vitest
```

`research/` には、DAWG、位置の各種符号化、LLM 辞書拡張など、**測って負けた実装**が残してある。
なぜ負けたかは [RESULTS.md](./RESULTS.md) に書いてある。

## 開発

```
vp install
vp check          # oxfmt + oxlint（type-aware）+ typecheck
vp test
vp run bench      # ビルド→検索の通し計測
```

lint は `correctness` / `suspicious` / `perf` / `pedantic` を全部 error で有効にし、
unicorn / typescript / import / promise / node / oxc のプラグインを入れている。
行数やクラス数のような**大きさのヒューリスティクスだけ**を理由付きで切っている
（`vite.config.ts` のコメント参照）。
