# tinypagefind

静的サイトの全文検索を、**ビルド時に合成した索引**で小さく速く動かす実験。

Pagefind との比較（同じサイト・同じ `<main>` 抽出、149ページ・4言語）:

| | Pagefind 1.6.0 | これ |
|---|---:|---:|
| 転送量（索引＋本文＋エンジン） | ~474 KB | ~141 KB |
| 実行時エンジン | wasm 55 KB + js 12 KB | 数 KB の JS（wasm なし） |
| 初回検索のラウンドトリップ | 4段（entry → wasm → chunk → fragment） | 1段 |
| ビルド | 13.5 MB のネイティブバイナリ | Node のみ |

## 動かす

```
node bench/synthesis.ts ~/git/copainter/docs-site/dist   # (a) 符号化合成
node bench/reorder.ts   ~/git/copainter/docs-site/dist   # 並べ替え
node bench/expand.ts    ~/git/copainter/docs-site/dist   # (c) LLM 辞書拡張
node --test bench/encodings.test.ts                       # 符号化の往復テスト
```

`bench/expand.ts` は `claude` CLI を呼ぶ。結果は `data/readings.json` にキャッシュされる。

## わかったこと

- **語ごとの符号化合成は負ける。** raw では 35% 小さくなるのに、全体 brotli 後は vint 単体に負ける。異質なバイト列がリスト間の冗長性を壊すため
- **勝つのはコーパス単位の選択。** 149ページでは vint、400ページではビットマップが最適。ビルド時に測って選ぶ
- **columnar レイアウトは 2〜6% 勝つ**（符号化ではなく構造）
- **LLM の読み拡張は 1クエリ 6 バイトで Recall 1.5% → 100%。** ビルド時のみ、実行時はテーブル引き
- 語の並べ替えは理論上 27% 効くが、置換コスト `log2(V!)` が利得を上回る

詳細は [RESULTS.md](./RESULTS.md)。

## 構成

```
src/bitio.ts       ビット読み書き + varint
src/encodings.ts   vint / for128 / elias-fano / interpolative / bitmap（往復テスト付き）
src/corpus.ts      ビルド済みサイトから本文抽出（<main> 優先）
src/postings.ts    Intl.Segmenter / バイグラムのトークナイザと転置索引構築
src/expand.ts      LLM 読み生成 + 圧縮された読み→語テーブル
bench/             計測
```
