# tinypagefind

静的サイトの全文検索を、**ビルド時に合成した索引**で小さく速く動かす。

```
$ node bin/tinypagefind.ts build ~/git/copainter/docs-site/dist --out=site.index
149 pages, 4917 terms -> site.index
82.5 KB in 333 ms
  dict           13.0 KB
  postings       10.4 KB
  postingLen      1.9 KB
  meta            2.3 KB
  text           54.7 KB

$ node bin/tinypagefind.ts search site.index チケット 消費
10 hits in 14.4 ms
/account/  プランとチケット | copainter ドキュメント
  プランと<mark>チケット</mark> 料金プラン、<mark>チケット</mark>の<mark>消費</mark>と有効期限…
```

Pagefind との比較（同じサイト・同じ `<main>` 抽出、149ページ・4言語）:

| | Pagefind 1.6.0 | これ |
|---|---:|---:|
| 総量 | 474 KB | **82.5 KB** |
| 初回ロード | 4段（entry → wasm → chunk → fragment） | **1段** |
| 実行時エンジン | wasm 55 KB + js 12 KB | 数 KB の JS（wasm なし） |
| ビルド | 13.5 MB のネイティブバイナリ | Node のみ |

## 設計

- **本文を同梱する。** 位置情報を持たない。フレーズ検証・ハイライト・近接ランキングは
  すべて本文から計算する（`indexOf` と再トークナイズで 6 ms 以内）
- **辞書は path-decomposed trie。** front-coding、DAWG、5種の整数符号化を測って最良
- **ポスティングは varint 差分。** tf は持たない（本文から数え直す）
- セクションごとに独立して brotli。必要な部分だけ展開する

位置情報は「本文を同梱しない」アーキテクチャでのみ価値がある。この規模では
38 KB の純損失（[RESULTS.md](./RESULTS.md) の⑧〜⑩）。

## 使い方

```
node bin/tinypagefind.ts build <siteDir> [--out=file] [--no-text] [--positions]
node bin/tinypagefind.ts search <indexFile> <query...>
node bin/tinypagefind.ts stats <indexFile>
```

ライブラリとして:

```ts
import { loadSite } from './src/corpus.ts';
import { buildIndex } from './src/build.ts';
import { openIndex } from './src/format.ts';
import { createSearch } from './src/search.ts';

const built = buildIndex(loadSite('dist'));
const search = createSearch(openIndex(built.bytes));
search.search('チケット 消費', { limit: 10, proximity: true });
```

## ファイル形式

```
[header 120 B][section 0][section 1]…

header: magic "TPF1" | version | flags | docCount | termCount | sectionCount
        section table: 8 × { id, offset, length }
```

| section | 中身 |
|---|---|
| dict | path-decomposed trie（前置と語尾を共有） |
| postings | doc-id の varint 差分 |
| postingLen | 語ごとのポスティング長（前方和でオフセット解決） |
| meta | URL・タイトル・言語・文書長（列指向） |
| text | 文書長 + UTF-8 |

## 計測

```
node bench/e2e.ts        # ビルド→検索の通し
node bench/synthesis.ts  # 符号化合成（負け）
node bench/rice.ts       # 位置符号化
node bench/granularity.ts# 位置の粒度と精度
node bench/proximity.ts  # 近接ランキング
node bench/latency.ts    # レイテンシ
node --test bench/*.test.ts
```

結果と判断の記録は [RESULTS.md](./RESULTS.md)。
