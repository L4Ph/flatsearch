# tinypagefind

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
import { tinypagefind } from "tinypagefind/vite";
export default { plugins: [tinypagefind()] };
```

```js
// astro.config.mjs
import { tinypagefind } from "tinypagefind/astro";
export default { integrations: [tinypagefind()] };
```

```ts
// rsbuild.config.ts
import { pluginTinypagefind } from "tinypagefind/rsbuild";
export default { plugins: [pluginTinypagefind()] };
```

ビルド後に `tinypagefind.index` が出力ディレクトリに書き出される。

オプション: `outFile` / `text`（既定 true）/ `positions`（既定 false）/ `pregzip`（`.gz` も吐く）/ `silent`。

## クライアント

```ts
import { loadIndex, createSearch } from "tinypagefind";

const reader = await loadIndex("/tinypagefind.index");
const search = createSearch(reader);

search.search("チケット 消費", { limit: 10 });
search.search('"ログイン 画面"'); // フレーズ
search.search("解約", { proximity: true }); // 近接ブースト
```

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
dist/index.mjs + dist/postings-*.mjs
  23.4 kB raw / 8.3 kB gzip / 7.3 kB brotli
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
