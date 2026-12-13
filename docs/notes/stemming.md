# Stemming: what to do instead of shipping Snowball

Question: for an 8.4 kB browser runtime that ships the page text, is there
something better than a Snowball stemmer for English morphology
(`refund` / `refunds` / `refunded` / `refunding`)?

Short answer: **do not ship a stemmer.** Expand candidates at query time and
rank on exact surface forms, because this architecture can separate the two.
Details and evidence below.

## What Snowball costs

Measured by bundling each package with Vite (`minify: true`) and gzipping the
output. Reproduce with the `measure.mjs` snippet in [Reproduction](#reproduction).

| Package                                | English only, minified |        gzip |
| -------------------------------------- | ---------------------: | ----------: |
| `stemmer` (Porter 1)                   |                2,079 B |   **842 B** |
| `wink-porter2-stemmer` (Porter2)       |                5,710 B | **1,904 B** |
| `lancaster-stemmer` (Paice/Husk)       |                7,532 B | **1,191 B** |
| `snowball-stemmer.jsx` (English entry) |               44,794 B |     7,714 B |

So the cheaper assumption is wrong in both directions: Porter2 is **1.9 kB
gzip**, not 5 kB, and not negligible against an 8.4 kB runtime (+23%).

## What Snowball does to English

Measured with `stemmer` (Porter), `wink-porter2-stemmer` (Porter2) and
`lancaster-stemmer` (Paice/Husk):

| word                                    | Porter           | Porter2          | Lancaster      | note                                                    |
| --------------------------------------- | ---------------- | ---------------- | -------------- | ------------------------------------------------------- |
| university / universe / universal       | univers          | univers          | univer         | **over-stemmed**: three unrelated senses collapse       |
| organization / organ                    | organ            | organ            | org            | **over-stemmed**                                        |
| analysis                                | analysi          | analysi          | analys         |                                                         |
| analyze                                 | analyz           | analyz           | analys         | Porter/Porter2 **under-stem**; Lancaster conflates them |
| policy / police                         | polici / polic   | polici / polic   | policy / pol   | **under-stemmed**: none of the three matches            |
| child / children                        | child / children | child / children | child / childr | **irregulars are not handled by any of them**           |
| person / people                         | person / peopl   | person / peopl   | person / peopl | same                                                    |
| refund / refunds / refunded / refunding | refund           | refund           | refund         | the case we actually care about works                   |

The algorithm is a suffix-rewriting heuristic, not a linguistic stemmer. The
Snowball project's own English page publishes the word/stem table these
behaviours come from (<https://snowballstem.org/algorithms/english/stemmer.html>),
and Willett's retrospective describes the design trade-offs
(Willett, _The Porter stemming algorithm: then and now_, Program 40(3), 2006,
doi:10.1108/00330330610681295).

## The alternatives

| Approach                              |                                                                               Runtime cost | What it buys                                                                                         | Primary source                                                                                                                                                  |
| ------------------------------------- | -----------------------------------------------------------------------------------------: | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Porter / Porter2 (Snowball)           |                                                                              0.8 to 1.9 kB | recall on regular suffixes; over- and under-stems                                                    | measured above; Willett 2006                                                                                                                                    |
| Krovetz                               | no JS package on npm (checked: `krovetz`, `krovetz-stemmer`); rule set plus exception list | **precision**: deliberately conservative, avoids the `univers` collapse                              | Krovetz, _Viewing morphology as an inference process_, SIGIR 1993, doi:10.1145/160688.160718                                                                    |
| Lancaster / Paice-Husk                |                                                                           1.2 kB, measured | more aggressive than Porter: conflates `analysis`/`analyze` (good) and `organization` to `org` (bad) | measured above                                                                                                                                                  |
| Light / s-stemming                    |                                                                                         ~0 | plural `s`/`es` only; high precision, low recall                                                     | Harman, _How effective is suffixing?_, JASIS 42(1), 1991, doi:10.1002/(SICI)1097-4571(199101)42:1<7::AID-ASI2>3.0.CO;2-P                                        |
| Query-time prefix matching            |                                                                                      **0** | any morphological variant that shares a prefix                                                       | Typesense: `prefix` defaults to `true`, "necessary for building autocomplete and instant search interfaces" (<https://typesense.org/docs/latest/api/search.md>) |
| Character n-grams                     |                                                                      0, but index explodes | language independent                                                                                 | McNamee & Mayfield, _Character N-Gram Tokenization for European Language Text Retrieval_, Information Retrieval 7, 2004, doi:10.1023/B:INRT.0000009441.78971.be |
| Unsupervised segmentation (Morfessor) |                                                                            build-time only | corpus-specific morphemes, no rules                                                                  | Creutz & Lagus, _Unsupervised discovery of morphemes_, ACL 2002 workshop, doi:10.3115/1118647.1118650                                                           |
| Do nothing                            |                                                                                          0 | BM25 already handles some co-occurrence                                                              | n/a                                                                                                                                                             |

The industry is not uniform here, which matters for the recommendation:

- **Lucene and Elasticsearch stem by default for English.** `EnglishAnalyzer`
  installs `PorterStemFilter`
  (<https://github.com/apache/lucene/blob/main/lucene/analysis/common/src/java/org/apache/lucene/analysis/en/EnglishAnalyzer.java>, line 108).
- **Hosted search-as-a-service favours prefix.** Typesense exposes `prefix`
  (default `true`) and has no stemming parameter in its search API; Meilisearch
  advertises prefix search rather than stemming
  (<https://www.meilisearch.com/llms.txt>).

Both designs are defensible. Which one is right depends on where you can afford
to be lossy.

## Krovetz, implemented

The paper is closed access (Unpaywall reports no open location for either the
SIGIR 1993 or the 2000 AI journal version). The reference implementation is
Lucene's `KStemmer.java`, a port of the CIIR/UMass original, and Lucene ships
**12,130 word/stem pairs as golden test data** (`kstemTestData.zip`). That is
what the port in `research/krovetz.ts` was validated against.

|                                      |                            |
| ------------------------------------ | -------------------------: |
| agreement with Lucene's golden pairs | **12,130 / 12,130 (100%)** |
| algorithm, minified + gzip           |                **2,202 B** |
| dictionary, 27,994 words, brotli     |               **74,291 B** |
| total                                |                 **~76 kB** |

Reproduce:

```sh
node research/kstem-dict.ts    # fetch KStemData1..8 + golden pairs into research/.kstem
node research/krovetz-bench.ts  # validate, then print the words below
```

Behaviour on the words that started this note:

| word                                    | Krovetz       | Porter2          |
| --------------------------------------- | ------------- | ---------------- |
| refund / refunds / refunded / refunding | refund        | refund           |
| university / universe / universal       | **unchanged** | univers          |
| organization / organ                    | **unchanged** | organ            |
| analysis / analyze                      | **unchanged** | analysi / analyz |
| policy / police                         | unchanged     | polici / polic   |
| child / children                        | unchanged     | child / children |

So Krovetz does exactly what it was designed to do: it refuses to conflate
words it is not sure about. It fixes the over-stemming half of Snowball's
problem and gives up the (already small) recall half. Irregulars are still
untouched.

### Can the corpus vocabulary replace the dictionary?

The index already ships every term the site contains, so the obvious idea is to
gate the rules on that instead of on a 28k-word lexicon. Measured on the
English pages of the copainter site (37 pages, 1,138 terms):

| Variant                                      | words changed | agreement with full KStem | precision of the changes |
| -------------------------------------------- | ------------: | ------------------------: | -----------------------: |
| gated, Krovetz's "already known" shortcut on | **0 / 1,138** |                     73.0% |                      n/a |
| gated, shortcut off                          |           402 |                     85.4% |                **64.4%** |

Both fail, for the same reason stated differently:

- With the shortcut on, **every input is a known word**, the corpus
  vocabulary contains the inflected forms themselves, so the stemmer never
  fires. This is not a bug in the port; it is what the shortcut is for.
- With the shortcut off, the rules run, but 36% of the changes disagree with
  real KStem. The corpus contains words that merely look like stems:
  `apply -> apple`, `active -> action`, `business -> busy`, `basic -> base`.
  A lexicon knows `apple` is not the root of `apply`; a vocabulary of surface
  forms does not.

**A corpus vocabulary is a sample of surface forms, not a lexicon.** Krovetz's
precision is exactly the part that the corpus cannot supply.

**The dictionary is the blocker, not the algorithm.** 2.2 kB is affordable;
74 kB is nine times the entire runtime, and the list carries the UMass
copyright notice (BSD-style, non-endorsement) on top of Apache-2.0 for the
Lucene port. Shipping it would change the licence surface of the package.

Alternatives that keep the algorithm and shrink the data:

- **Bloom filter over the word list.** 10 bits/key for a 1% false-positive rate
  is ~35 kB; false positives mean over-stemming, which is the error Krovetz
  exists to avoid.
- **Minimal perfect hash plus fingerprints.** ~8 bits/key is ~28 kB.
- **Truncate the dictionary** to the words that matter for the site. This is
  the only option that gets under 10 kB, and it makes the stemmer
  corpus-specific, which is a different product.

## What shipped

No stemmer. Two zero-data mechanisms in `src/core/search.ts`:

1. **Prefix expansion.** For a Latin token of four or more characters, every
   dictionary term that starts with it joins the query as a _related_ form.
   `refund` reaches `refunds`, `refunding`, `refundable`.
2. **Stripped roots.** Common suffixes (`ies`, `es`, `s`, `ing`, `ed`, `ly`,
   `er`, `est`) are stripped, and the result is kept only when it is a real
   term in this index. `classes` reaches `class`; `class` does not reach
   `clas`, because `clas` is not a term.

Ranking keeps the exact form on top: related forms count at 0.25 in the first
pass and 0.25 of a term frequency in the second, so a document containing
`refund` outranks one containing only `refunding`, while both are reachable.

|                                               |   before |                    after |
| --------------------------------------------- | -------: | -----------------------: |
| runtime, gzip                                 |  8,439 B |              **9,523 B** |
| query latency (100 queries, copainter corpus) |  0.83 ms |              **0.93 ms** |
| artifact size                                 | 311.8 KB | **311.8 KB** (unchanged) |

The trade this makes against Snowball:

- `refund` / `refunds` / `refunding`, same as Porter2.
- `university` / `universe` / `universal`, **kept apart** (Porter2 collapses them).
- `classes` / `class`, reached in both directions.
- `class` also reaches `classic`, which Porter2 would not. Exact matches rank
  first, so the cost is a tail result rather than a wrong top hit.
- `child` / `children`, `person` / `people`, still not handled. No rule-based
  approach handles them; only a table does.

## The part that decides it for this architecture

flatsearch ships the page text and always runs a second pass over the top
candidates to recompute term frequencies and proximity. That gives two separate
stages:

1. **Candidate generation**, needs recall. It is allowed to be generous and
   approximate, because a wrong candidate only costs CPU.
2. **Ranking**, needs precision, and it already has the exact surface text of
   every candidate.

If stemming lives in the index, both stages inherit the stemmer's errors: a
search for `university` cannot tell `universal` apart because the index no
longer contains the distinction. If stemming is replaced by query-time prefix
expansion, the index keeps the surface forms and stage 2 can reward the exact
one. The same 1.9 kB buys more precision when it is spent on ranking than on a
lossy index.

This is the difference from Pagefind: it embeds stems in the index and ranks on
them. We do not have to.

## Recommendation

1. **Ship no stemmer by default.** Nothing in the core changes.
2. **Expand Latin tokens by prefix at query time**, minimum four characters,
   candidates only. Zero bytes, uses the existing trie scan.
3. **Rank exact surface matches above prefix matches** in the second pass, with
   a small damping factor rather than a hard filter, so `refunds` still surfaces
   for `refund` but a document containing `refund` outranks one containing only
   `refunding`.
4. **Do not bake stems into the index.** It makes the artifact
   language-specific, irreversible without a rebuild, and it throws away the
   signal stage 2 needs.
5. **If English irregulars matter** (`child`/`children`, `person`/`people`), add
   an optional table generated at build time. A few hundred entries is a few kB
   and it can be an opt-in entry point, not core.

What not to do:

- Character n-grams as a general strategy, index size grows several-fold and
  Latin scripts do not need it.
- Lancaster, 1.2 kB, and it trades one error for another: it fixes
  `analysis`/`analyze` but collapses `organization` and `organ` to `org`.
- Lemmatization, needs a POS tagger and a lexicon; out of budget by an order of
  magnitude.

## Reproduction

Sizes:

```sh
mkdir /tmp/stem-size && cd /tmp/stem-size && npm init -y
npm install stemmer wink-porter2-stemmer snowball-stemmer.jsx
# bundle each entry with Vite (build.lib, minify: true), gzip the output
```

Behaviour:

```sh
node -e "const {stemmer}=require('stemmer'); const p2=require('wink-porter2-stemmer');
for (const w of ['university','universe','universal','analysis','analyze','child','children'])
  console.log(w, stemmer(w), p2(w));"
```

Corpus note: these are algorithm-level measurements. They say nothing about the
retrieval impact on a particular corpus; that needs a query set with relevance
judgements, which this repository does not have.
