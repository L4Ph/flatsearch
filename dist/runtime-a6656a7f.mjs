import { r as icuTokenizer, s as openIndex } from "./postings-884a7a32.mjs";
// src/core/search.ts
const K1 = 1.2;
const B = .75;
const EXCERPT_BEFORE = 80;
const EXCERPT_AFTER = 160;
const DEFAULT_RERANK = 60;
const TOKEN_CACHE_MAX = 512;
/** Multiplier when every query term is in the title, and per-term weight otherwise. */
const TITLE_FULL = 2;
const TITLE_PARTIAL = .25;
/** CJK has no spaces, so compound titles need a substring check. */
const CJK = /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF]/u;
const PREFIX_MIN_LENGTH = 4;
const PREFIX_MAX_TERMS = 64;
/** How much a related form is worth next to the exact token. */
const RELATED_WEIGHT = .25;
const LATIN_WORD = /^[a-z0-9]+$/u;
function makeTitleCache(reader, tokenizer) {
	const cache = /* @__PURE__ */ new Map();
	return (doc) => {
		const hit = cache.get(doc);
		if (hit) return hit;
		const tokens = new Set(tokenizer.tokenize(reader.doc(doc).title));
		cache.set(doc, tokens);
		return tokens;
	};
}
function makeTokenCache(reader, tokenizer) {
	const cache = /* @__PURE__ */ new Map();
	return (doc) => {
		const hit = cache.get(doc);
		if (hit) return hit;
		const tokens = tokenizer.tokenize(reader.text(doc));
		if (cache.size >= TOKEN_CACHE_MAX) {
			const oldest = cache.keys().next();
			if (oldest.done !== true) cache.delete(oldest.value);
		}
		cache.set(doc, tokens);
		return tokens;
	};
}
/** Suffixes that can be stripped from a query token to recover a stem. */
const STRIPPED = [
	["ies", "y"],
	["es", ""],
	["s", ""],
	["ing", ""],
	["ed", ""],
	["ly", ""],
	["est", ""],
	["er", ""]
];
/** Forms that a stem can take, used when expanding from a stripped root. */
const INFLECTIONS = [
	"",
	"s",
	"es",
	"ed",
	"d",
	"ing",
	"ly",
	"er",
	"est"
];
const isTerm = (reader, term) => reader.termsWithPrefix(term, 1)[0] === term;
/**
* Stems obtained by stripping a suffix, kept only when the result is a real
* term in this index. Stripping "s" from "refunds" yields "refund", which is a
* term, so the whole refund family joins the query. Stripping "s" from "class"
* yields "clas", which is not, so "class" is left alone.
*/
function strippedRoots(reader, word) {
	const candidates = /* @__PURE__ */ new Set();
	for (const [suffix, replacement] of STRIPPED) {
		if (!word.endsWith(suffix)) continue;
		const stem = word.slice(0, -suffix.length);
		if (stem.length < 3) continue;
		const base = stem + replacement;
		candidates.add(base);
		if (suffix === "ing" || suffix === "ed") candidates.add(`${base}e`);
		const last = base.at(-1);
		if (last !== void 0 && last === base.at(-2)) candidates.add(base.slice(0, -1));
	}
	candidates.delete(word);
	return [...candidates].filter((candidate) => isTerm(reader, candidate));
}
/**
* Related surface forms for one query token.
*
* Prefix expansion covers the forward direction ("refund" reaches "refunds",
* "refunding", "refundable"); stripped roots cover the reverse ("classes"
* reaches "class"). The exact token always outranks both in the second pass,
* which is what keeps "class" from losing to "classic".
*/
function relatedForms(reader, word) {
	const forms = /* @__PURE__ */ new Set();
	if (!LATIN_WORD.test(word) || word.length < PREFIX_MIN_LENGTH) return forms;
	for (const term of reader.termsWithPrefix(word, PREFIX_MAX_TERMS)) if (term !== word) forms.add(term);
	for (const root of strippedRoots(reader, word)) for (const suffix of INFLECTIONS) {
		const form = root + suffix;
		if (form !== word && isTerm(reader, form)) forms.add(form);
	}
	return forms;
}
function collectTerms(ctx, texts) {
	const out = [];
	for (const text of texts) {
		const exact = ctx.reader.postings(text) ?? [];
		const forms = relatedForms(ctx.reader, text);
		const seen = new Set(exact);
		const related = [];
		for (const form of forms) for (const doc of ctx.reader.postings(form) ?? []) {
			if (seen.has(doc)) continue;
			seen.add(doc);
			related.push(doc);
		}
		const df = exact.length > 0 ? exact.length : related.length;
		const idf = Math.log(1 + (ctx.docCount - df + .5) / (df + .5));
		out.push({
			text,
			exact,
			related,
			forms,
			idf
		});
	}
	return out;
}
function makeLangFilter(ctx, lang) {
	if (lang === void 0) return void 0;
	const wants = (Array.isArray(lang) ? lang : [lang]).map((value) => value.toLowerCase());
	return (doc) => {
		const value = ctx.reader.doc(doc).lang.toLowerCase();
		return wants.some((want) => value === want || value.startsWith(`${want}-`));
	};
}
/**
* Pass 1: document-level presence with idf weighting. No term frequencies are
* stored in the artifact, so the first pass only ranks documents by which query
* terms they contain; related forms count for less.
*/
function firstPass(ctx, queryTerms, keep) {
	const scores = new Float64Array(ctx.docCount);
	for (const term of queryTerms) {
		for (const doc of term.exact) scores[doc] += term.idf;
		for (const doc of term.related) scores[doc] += term.idf * RELATED_WEIGHT;
	}
	const candidates = [];
	for (let doc = 0; doc < ctx.docCount; doc++) if (scores[doc] > 0 && (keep === void 0 || keep(doc))) candidates.push(doc);
	candidates.sort((a, b) => scores[b] - scores[a]);
	return {
		scores,
		candidates
	};
}
/** BM25 with real term frequencies read back from the candidate's text. */
function bm25(ctx, queryTerms, tokens) {
	const dl = tokens.length || 1;
	let score = 0;
	for (const term of queryTerms) {
		let tfExact = 0;
		let tfRelated = 0;
		for (const token of tokens) if (token === term.text) tfExact++;
		else if (term.forms.has(token)) tfRelated++;
		const tf = tfExact + RELATED_WEIGHT * tfRelated;
		if (tf === 0) continue;
		score += term.idf * (tf * 2.2 / (tf + K1 * (.25 + B * dl / ctx.avgLength)));
	}
	return score;
}
/** Pass 2: re-score candidates with tf, drop documents that miss a phrase, and
*  optionally boost documents where the query terms sit close together. */
function rerank(ctx, input) {
	const { queryTerms, phrases, pool, proximity } = input;
	const terms = queryTerms.map((term) => term.text);
	const out = [];
	for (const doc of pool) {
		const tokens = ctx.tokensOf(doc);
		if (phrases.length > 0 && !phrases.every((phrase) => containsSequence(tokens, phrase))) continue;
		let score = bm25(ctx, queryTerms, tokens);
		const title = ctx.titleTokensOf(doc);
		const titleText = ctx.reader.doc(doc).title;
		let inTitle = 0;
		for (const term of queryTerms) if (title.has(term.text) || [...term.forms].some((form) => title.has(form)) || CJK.test(term.text) && titleText.includes(term.text)) inTitle++;
		if (inTitle > 0) {
			const coverage = inTitle / queryTerms.length;
			score *= coverage === 1 ? TITLE_FULL : 1 + TITLE_PARTIAL * coverage;
		}
		if (proximity && terms.length > 1) {
			const span = minSpan(tokens, terms);
			if (span !== null) score *= 1 + 2 / span;
		}
		out.push({
			doc,
			score
		});
	}
	out.sort((a, b) => b.score - a.score);
	return out;
}
function toResult(ctx, candidate, terms, phrases, hasText) {
	const meta = ctx.reader.doc(candidate.doc);
	return {
		url: meta.url,
		title: meta.title,
		lang: meta.lang,
		score: candidate.score,
		excerpt: hasText ? makeExcerpt(ctx.reader.text(candidate.doc), terms, phrases) : ""
	};
}
function runQuery(ctx, query, opts) {
	const limit = opts.limit ?? 10;
	const depth = opts.rerankDepth ?? DEFAULT_RERANK;
	const { terms, phrases } = parseQuery(query, ctx.tokenizer, ctx.reader);
	if (terms.length === 0 && phrases.length === 0) return [];
	const queryTerms = collectTerms(ctx, terms);
	const first = firstPass(ctx, queryTerms, makeLangFilter(ctx, opts.lang));
	const hasText = (ctx.reader.flags & 1) !== 0;
	const poolSize = hasText ? Math.min(first.candidates.length, Math.max(limit * 4, depth)) : limit;
	const pool = first.candidates.slice(0, poolSize);
	return (hasText ? rerank(ctx, {
		queryTerms,
		phrases,
		pool,
		proximity: opts.proximity === true
	}) : pool.map((doc) => ({
		doc,
		score: first.scores[doc]
	}))).slice(0, limit).map((candidate) => toResult(ctx, candidate, terms, phrases, hasText));
}
function createSearch(reader, tokenizer = icuTokenizer({ dropParticles: true })) {
	const ctx = {
		reader,
		tokenizer,
		docCount: reader.docCount,
		avgLength: reader.avgLength,
		tokensOf: makeTokenCache(reader, tokenizer),
		titleTokensOf: makeTitleCache(reader, tokenizer)
	};
	return { search(query, opts = {}) {
		return runQuery(ctx, query, opts);
	} };
}
/** A run of CJK characters with no spaces. */
const CJK_CHUNK = /^[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]+$/u;
/**
* Split a CJK run against the index's own dictionary, longest match first.
*
* The build used this machine's Intl.Segmenter; the browser ships a different
* ICU version and can split the same text differently ("制作" as one word or as
* two), which would produce query terms the index never saw. Segmenting with
* the dictionary removes that dependency: if 制作 is a term here, it is the
* term we search for.
*/
function dictionarySplit(reader, chunk) {
	const out = [];
	let i = 0;
	while (i < chunk.length) {
		let matched = "";
		for (let size = Math.min(8, chunk.length - i); size >= 1; size--) {
			const candidate = chunk.slice(i, i + size);
			if (isTerm(reader, candidate)) {
				matched = candidate;
				break;
			}
		}
		if (matched === "") {
			i += 1;
			continue;
		}
		out.push(matched);
		i += matched.length;
	}
	return out;
}
function parseQuery(query, tokenizer, reader) {
	const terms = [];
	const phrases = [];
	const plain = (chunk) => {
		if (CJK_CHUNK.test(chunk)) {
			const split = dictionarySplit(reader, chunk);
			if (split.length > 0) return split;
		}
		return tokenizer.tokenize(chunk);
	};
	for (const match of query.matchAll(/"([^"]+)"|(\S+)/gu)) if (match[1]) {
		const tokens = tokenizer.tokenize(match[1]);
		if (tokens.length > 0) phrases.push(tokens);
		for (const token of tokens) terms.push(token);
	} else if (match[2]) for (const token of plain(match[2])) terms.push(token);
	return {
		terms: [...new Set(terms)],
		phrases
	};
}
/** True when `seq` occurs as a contiguous token subsequence of `tokens`. */
function containsSequence(tokens, seq) {
	if (seq.length === 0) return true;
	outer: for (let i = 0; i + seq.length <= tokens.length; i++) {
		for (let j = 0; j < seq.length; j++) if (tokens[i + j] !== seq[j]) continue outer;
		return true;
	}
	return false;
}
function minSpan(tokens, terms) {
	const tagOf = new Map(terms.map((term, index) => [term, index]));
	const items = [];
	tokens.forEach((token, pos) => {
		const tag = tagOf.get(token);
		if (tag !== void 0) items.push({
			pos,
			tag
		});
	});
	if (items.length < terms.length) return null;
	const seen = /* @__PURE__ */ new Map();
	let distinct = 0;
	let best = Number.POSITIVE_INFINITY;
	let left = 0;
	for (let right = 0; right < items.length; right++) {
		const tag = items[right].tag;
		const next = (seen.get(tag) ?? 0) + 1;
		seen.set(tag, next);
		if (next === 1) distinct++;
		while (distinct === terms.length) {
			best = Math.min(best, items[right].pos - items[left].pos + 1);
			const leftTag = items[left].tag;
			const leftCount = (seen.get(leftTag) ?? 0) - 1;
			seen.set(leftTag, leftCount);
			if (leftCount === 0) distinct--;
			left++;
		}
	}
	return Number.isFinite(best) ? best : null;
}
const HTML_ESCAPES = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	"\"": "&quot;"
};
function escapeHtml(text) {
	return text.replaceAll(/[&<>"]/gu, (char) => HTML_ESCAPES[char] ?? char);
}
function escapeRegExp(text) {
	return text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}
function makeExcerpt(text, terms, phrases) {
	const needles = [...phrases.map((phrase) => phrase.join(" ")), ...terms].filter((needle) => needle !== "");
	const haystack = text.normalize("NFKC").toLowerCase();
	let at = -1;
	for (const needle of needles) {
		const index = haystack.indexOf(needle);
		if (index >= 0 && (at < 0 || index < at)) at = index;
	}
	const from = Math.max(0, at - EXCERPT_BEFORE);
	const to = Math.min(text.length, Math.max(0, at) + EXCERPT_AFTER);
	const slice = escapeHtml(text.slice(from, to).trim());
	if (needles.length === 0) return slice;
	const pattern = new RegExp(`(${needles.map((needle) => escapeRegExp(needle)).join("|")})`, "giu");
	const marked = slice.replaceAll(pattern, "<mark>$1</mark>");
	return `${from > 0 ? "…" : ""}${marked}${to < text.length ? "…" : ""}`;
}
// src/runtime.ts
const isGzip = (bytes) => bytes.length > 2 && bytes[0] === 31 && bytes[1] === 139;
/**
* Accepts either the raw artifact (the transport already decompressed it, e.g.
* `Content-Encoding: br`) or a gzip file for hosts that do not compress.
* Decompression is the platform's, so no decoder ships to the client.
*/
async function decodeArtifact(bytes) {
	if (!isGzip(bytes)) return bytes;
	if (typeof DecompressionStream === "undefined") throw new TypeError("flatsearch: gzip artifact but DecompressionStream is unavailable");
	const stream = new Blob([bytes.slice().buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}
/** Fetch, decode and open an artifact. */
async function loadIndex(url, init) {
	const res = await fetch(url, init);
	if (!res.ok) throw new Error(`flatsearch: ${res.status} ${res.statusText} for ${url}`);
	return openIndex(await decodeArtifact(new Uint8Array(await res.arrayBuffer())));
}
export { loadIndex as n, createSearch as r, decodeArtifact as t };

//# sourceMappingURL=runtime-a6656a7f.mjs.map