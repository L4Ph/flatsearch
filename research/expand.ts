import { execFileSync } from "node:child_process";

/**
 * Ask an LLM for the kana readings of Japanese terms.
 *
 * The point is not that the model is magic; it is that this runs at build time
 * and produces a tiny static table. Nothing about it needs to exist at runtime.
 */
export type Readings = Record<string, string>;

const PROMPT = (terms: string[]) =>
  "次の日本語の専門用語のひらがな読みをJSONで返してください。出力はJSONオブジェクトのみ、説明不要。\n" +
  JSON.stringify({ terms });

function extractJson(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start)
    throw new Error(`no JSON object in LLM output: ${text.slice(0, 120)}`);
  return JSON.parse(body.slice(start, end + 1));
}

export function fetchReadings(terms: string[], batch = 40): Readings {
  const out: Readings = {};
  for (let i = 0; i < terms.length; i += batch) {
    const chunk = terms.slice(i, i + batch);
    let lastErr: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const stdout = execFileSync("claude", ["-p", PROMPT(chunk)], {
          encoding: "utf8",
          timeout: 180_000,
          maxBuffer: 8 << 20,
        });
        const parsed = extractJson(stdout) as Readings;
        for (const t of chunk) {
          const r = parsed[t];
          if (typeof r === "string" && /^[\u3040-\u309Fー]+$/u.test(r)) out[t] = r;
        }
        break;
      } catch (e) {
        lastErr = e;
      }
    }
    if (Object.keys(out).length === 0 && i === 0) throw lastErr;
  }
  return out;
}

export interface ExpansionEntry {
  reading: string;
  /** Term ids that share this reading. Ambiguous readings fan out. */
  terms: number[];
}

/**
 * Compact table: readings front-coded in sorted order, term ids as varint
 * deltas. Roughly `sum(len(reading)) + 2 bytes` per entry.
 */
export function encodeExpansion(entries: ExpansionEntry[]): Uint8Array {
  const sorted = [...entries].sort((a, b) =>
    a.reading < b.reading ? -1 : a.reading > b.reading ? 1 : 0,
  );
  const out: number[] = [];
  const put = (v: number) => {
    while (v >= 0x80) {
      out.push((v & 0x7f) | 0x80);
      v >>>= 7;
    }
    out.push(v);
  };
  put(sorted.length);
  let prev = "";
  for (const e of sorted) {
    let p = 0;
    while (p < e.reading.length && p < prev.length && e.reading[p] === prev[p]) p++;
    put(p);
    const suffix = new TextEncoder().encode(e.reading.slice(p));
    put(suffix.length);
    for (const b of suffix) out.push(b);
    put(e.terms.length);
    let last = 0;
    for (const t of [...e.terms].sort((a, b) => a - b)) {
      put(t - last);
      last = t;
    }
    prev = e.reading;
  }
  return Uint8Array.from(out);
}
