# Measurements

Every number here comes from one corpus and the scripts in `research/`.
The purpose of the document is not the numbers themselves but the
decisions they forced. Each section ends with what we did about it.

## Setup

|             |                                                                     |
| ----------- | ------------------------------------------------------------------- |
| Corpus      | `copainter/docs-site/dist` — 149 pages, 4 languages (ja/en/zh/ko)   |
| Text        | 248 KB UTF-8, 36,719 tokens, 4,917 distinct terms                   |
| Extraction  | `<main>` if present, else `<article>`, else `<body>`; tags stripped |
| Tokenizer   | `Intl.Segmenter("ja")`, NFKC, lowercase, particles dropped          |
| Compression | none in the artifact; the transport compresses the whole file       |

Reproduce with `vp run bench` and the scripts under `research/`.

## Decisions at a glance

| Question                               | Answer                                       | Evidence |
| -------------------------------------- | -------------------------------------------- | -------- |
| Encode each term differently?          | **No** — one encoding for the whole index    | §1       |
| Front-coding, trie or DAWG for terms?  | **Path-decomposed trie**                     | §2       |
| Store term frequencies?                | **No** — recompute from the text             | §3       |
| Store positions?                       | **No** — verify in the text                  | §4, §5   |
| If positions are unavoidable?          | **Enumerative coding**, not Rice, not blocks | §3, §4   |
| Per-section or whole-file compression? | **Whole file**, at the transport             | §6       |

## 1. Per-term encoding synthesis (rejected)

Each postings list was encoded five ways (varint, FOR-128, Elias-Fano,
interpolative, bitmap) and the smallest was chosen per term.

| Strategy                              | doc-IDs raw | doc-IDs brotli |
| ------------------------------------- | ----------: | -------------: |
| all varint                            |      21,007 |     **10,665** |
| all interpolative                     |      13,768 |         12,397 |
| per-term minimum                      |      13,704 |         12,496 |
| per-term minimum, grouped by encoding |      13,704 |         11,799 |
| mix varint + bitmap, grouped          |      18,674 |         10,698 |

Raw size improved 35%, but compressed size got **worse**. Mixing
encodings destroys the cross-list redundancy brotli exploits. A second
corpus (400 pages) flipped which single encoding wins (bitmap beat
varint there) but per-term synthesis still lost to the best single
choice.

**Decision:** measure every encoding at build time and pick one for the
whole index. Heterogeneity is the thing compression cannot tolerate.

## 2. Dictionary

| Structure                     | States/nodes | Label bytes |    raw |     brotli |
| ----------------------------- | -----------: | ----------: | -----: | ---------: |
| Front-coded strings           |            — |      31,027 | 31,027 |     13,872 |
| Path-decomposed trie          |        5,638 |      21,193 | 28,948 | **13,351** |
| Minimal DAWG, path-compressed |        1,372 |      20,308 | 32,983 |     15,493 |

The DAWG has four times fewer states and still loses. A tree implies
parent/child through ordering; a DAG has to store every transition
(labels plus targets, 5,279 edges at ~2.4 B each), and it cannot recover
a term id from a terminal state because suffixes are shared, so it also
needs a perfect hash. Implicit structure beats explicit structure.

**Decision:** path-decomposed trie. `pdt-write.ts` builds it,
`pdt-read.ts` reads it, so the browser never bundles the builder.

## 3. Positions

Positions are the largest optional section. All variants below encode
the same 36,719 occurrences.

| Encoding                       |        raw | compressed | bits/occurrence |
| ------------------------------ | ---------: | ---------: | --------------: |
| Interleaved varint             |     88,438 |     58,769 |            12.8 |
| Columnar varint (counts, gaps) |     88,438 |     57,565 |            12.5 |
| Per-doc interpolative          |     85,815 |     63,863 |            13.9 |
| Rice, fixed first position     |     35,289 |     35,293 |             7.7 |
| Rice, first position modelled  |     34,744 |     34,779 |             7.6 |
| **Enumerative + range coder**  | **33,604** | **33,608** |         **7.3** |
| Combinatorial bound            |          — |     33,600 |             7.3 |

Two findings:

1. **The first occurrence is the minimum of k uniform points**, not a
   uniform draw. Coding it at fixed width `log2(L)` wasted `log2(k+1)`
   bits per group; it was 61% of all position bytes (22,131 of 35,919).
2. **Fixed-width interp cannot reach the bound.** Rounding each element
   to whole bits costs about 1.3 bits per element, which is exactly the
   gap. Enumerative coding — walk the document's slots and
   arithmetic-code "does this slot hold the next occurrence?" with
   P = remaining points / remaining slots — telescopes to
   `log2 C(L,k)` with no rounding.

**Decision:** if positions are stored, use the range coder. It reaches
the bound (33,608 vs 33,600 measured) with no model table, since the
probability follows from `(k, L, slot)`. Otherwise store none.

A correction worth recording: an earlier version of this document
claimed the bound was 30,333 B and that Rice was 8.7 KB above it. That
was a bug in the `lgamma`-based binomial calculation, which returned a
negative value for `n < 10`. The real bound is 33,600 B and the real
headroom was 1.6 KB, all of which the enumerative coder takes.

## 4. Position granularity and accuracy

400 phrase queries of 2-3 tokens sampled from the corpus. Ground truth
is the set of pages containing the tokens consecutively.

| Granularity             |      P@10 |  R@10 | fetch p50 | fetch p90 | index B |
| ----------------------- | --------: | ----: | --------: | --------: | ------: |
| exact                   | **1.000** | 0.960 |         2 |        10 |  37,874 |
| block 16                |     0.841 | 0.898 |         2 |        10 |  18,567 |
| block 32                |     0.808 | 0.928 |         2 |        10 |  13,666 |
| block 128               |     0.722 | 0.930 |         3 |        13 |   6,044 |
| block* 16 (overlapping) |     0.781 | 0.936 |         2 |        11 |  18,567 |
| documents only          |     0.676 | 0.923 |         4 |        14 |      22 |

- Block granularity **loses recall too**: a phrase that straddles a
  block boundary is in no block's posting. Indexing each occurrence into
  its previous block as well restores recall and adds false positives,
  netting out the same.
- The middle ground is dominated. Block 32 pays 13.7 KB for P@10 0.81
  while document-level costs nothing and gets 0.68.
- With text verification every granularity is exact; only the fetch
  volume differs (2.3 KB vs 4.8 KB per query).

**Decision:** exact positions or none. No block granularity.

## 5. Proximity ranking

Phrase filtering can be replaced by verifying in the text. Proximity
_ranking_ cannot, because it needs every candidate's positions. Queries
are 2-3 terms sampled from a 40-token window of one page; that page is
the only relevant result. A scatter control samples terms independently
from the whole document.

| Ranker              | window MRR@10 | window top-1 | scatter MRR@10 |
| ------------------- | ------------: | -----------: | -------------: |
| BM25                |         0.679 |        0.510 |          0.684 |
| BM25 + 4x proximity |     **0.740** |    **0.600** |          0.675 |
| proximity only      |         0.769 |        0.652 |          0.626 |

Proximity is a real signal (+9% MRR, +9 points top-1) for queries whose
words belong together, and neutral-to-harmful for unrelated terms.

**Decision:** still no stored positions. Tokenising the top 50
candidates takes 6 ms, so the same ranking can be computed from the
text in the shipped architecture.

## 6. Latency

Cold start: 0.8 ms to brotli-decompress the 304 KB artifact, 3.6 ms to
decode 4,917 terms and 20,757 postings. Per query, averaged over 198
queries:

| Phase                 | pre-tokenised | tokenise candidates per query |
| --------------------- | ------------: | ----------------------------: |
| query tokenisation    |       0.01 ms |                       0.01 ms |
| BM25                  |       0.01 ms |                       0.01 ms |
| proximity over top 50 |       0.14 ms |                       3.36 ms |
| excerpts for top 10   |       0.01 ms |                       0.01 ms |
| **total**             |   **0.16 ms** |                   **3.39 ms** |

CPU is not the constraint; transfer is. On a 4G profile (50 ms RTT,
5 Mbps):

| Configuration                         | round trips | transfer |   total |
| ------------------------------------- | ----------: | -------: | ------: |
| text shipped (80 KB)                  |           1 |   128 ms | ~183 ms |
| index only (26 KB) + 10 pages of text |           2 |    61 ms | ~165 ms |
| index + positions (64 KB) + text      |           2 |   121 ms | ~229 ms |

**Positions make the first search slower.** They are a per-query byte
saving that pays back after roughly eight searches, not a latency fix.

## 7. Final size

The artifact stores sections uncompressed; the transport compresses the
file.

|                               |             |
| ----------------------------- | ----------: |
| artifact, raw                 |    311.8 KB |
| with `Content-Encoding: br`   | **80.4 KB** |
| with `Content-Encoding: gzip` |    101.7 KB |
| per-section brotli (rejected) |     82.5 KB |

Whole-file Brotli is smaller _and_ removes the decompressor from the
runtime, so the reader has no `node:zlib` and no WASM.

Pagefind 1.6.0 on the same site and the same `<main>` extraction:

| Pagefind    |       bytes |
| ----------- | ----------: |
| index       |     227,756 |
| fragments   |     178,383 |
| wasm        |      55,386 |
| js (brotli) |      12,080 |
| **total**   | **473,605** |

`80.4 KB vs 473.6 KB`, one round trip instead of four, no WASM.

## 8. What did not help

Recorded so it is not retried:

- Per-term encoding synthesis (§1)
- DAWG / minimal DFA (§2)
- Bit-packing postings — brotli already does the same work
- Term reordering by posting signature: 27% on doc-IDs, but the
  permutation costs `log2(V!) ≈ 6.6 KB` and the saving was 4.2 KB
- Document reordering by Jaccard similarity: 0.9%
- Compressing sections individually (§7)
- A context model over position quotients: 81 B on quotients and 126 B
  on low bits, before paying for the tables

## 9. What did help

- Whole-file transport compression, and shipping the text instead of
  positions
- Dropping term frequencies and recomputing them in a second pass
- Path-decomposed trie for terms, split into read and write modules
- Rice coding, then enumerative coding, for positions
- Columnar layout over interleaved when a section is not the text
