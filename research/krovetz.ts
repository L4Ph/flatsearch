/**
 * Krovetz stemmer (KStem), ported from Lucene's KStemmer.java, which is itself
 * derived from the CIIR/UMass original.
 *
 * Copyright © 2003 Center for Intelligent Information Retrieval, University of
 * Massachusetts, Amherst. Apache License 2.0 for the Lucene port.
 *
 * The algorithm is a pipeline of suffix rules, and **every rule is gated by a
 * dictionary lookup**: a transformation is only accepted when the result is a
 * known word. That dictionary is 27,495 entries, which is why this lives in
 * `research/` rather than in the package.
 *
 *   node research/kstem-dict.ts   # fetch the word list first
 */
export interface DictEntry {
  /** Set when the word maps directly to another word (e.g. "Italians" -> "Italy"). */
  root: string | null;
  /** Set for words the rules must not touch. */
  exception: boolean;
}

export interface KstemDict {
  entry(word: string): DictEntry | null;
}

const MAX_WORD_LEN = 50;

/** Mirrors Lucene's OpenStringBuilder: setCharAt writes past the logical length. */
class Word {
  private buf: string[] = [];
  length = 0;

  reset(text: string): void {
    this.buf = text.split("");
    this.length = text.length;
  }

  charAt(i: number): string {
    return this.buf[i] ?? "";
  }

  setCharAt(i: number, ch: string): void {
    this.buf[i] = ch;
  }

  setLength(n: number): void {
    this.length = n;
  }

  write(ch: string): void {
    this.buf[this.length++] = ch;
  }

  append(text: string): void {
    for (const ch of text) this.write(ch);
  }

  toString(): string {
    return this.buf.slice(0, this.length).join("");
  }
}

export class Krovetz {
  private readonly word = new Word();
  /** Index of the last character. */
  private k = 0;
  /** Index of the last character of the stem, set by endsIn. */
  private j = 0;
  private matched = false;
  private matchedRoot: string | null = null;
  private result: string | null = null;

  private readonly dict: KstemDict;
  /** When false, skip the "already a known word, leave it alone" shortcut.
   *  A corpus vocabulary contains the inflected forms themselves, so with the
   *  shortcut on, every input is "known" and nothing is ever stemmed. */
  private readonly direct: boolean;

  constructor(dict: KstemDict, opts: { direct?: boolean } = {}) {
    this.dict = dict;
    this.direct = opts.direct ?? true;
  }

  stem(term: string): string {
    if (term.length <= 2 || term.length >= MAX_WORD_LEN - 1) return term;
    if (!/^[a-zA-Z]+$/u.test(term)) return term;

    if (this.direct) {
      const direct = this.dict.entry(term);
      if (direct !== null) return direct.root ?? term;
    }

    this.result = null;
    this.word.reset(term);
    this.k = term.length - 1;
    this.matched = false;
    this.matchedRoot = null;

    this.plural();
    if (!this.matched) this.pastTense();
    if (!this.matched) this.aspect();
    if (!this.matched) this.ityEndings();
    if (!this.matched) this.nessEndings();
    if (!this.matched) this.ionEndings();
    if (!this.matched) this.erOrEndings();
    if (!this.matched) this.lyEndings();
    if (!this.matched) this.alEndings();
    if (!this.matched) this.iveEndings();
    if (!this.matched) this.izeEndings();
    if (!this.matched) this.mentEndings();
    if (!this.matched) this.bleEndings();
    if (!this.matched) this.ismEndings();
    if (!this.matched) this.icEndings();
    if (!this.matched) this.ncyEndings();
    if (!this.matched) this.nceEndings();

    if (this.matched) return this.matchedRoot ?? this.word.toString();
    return this.word.toString();
  }

  // ---------------------------------------------------------------- helpers

  private endsIn(...suffix: string[]): boolean {
    const len = suffix.length;
    if (len > this.k) return false;
    const start = this.word.length - len;
    for (let i = 0; i < len; i++) {
      if (this.word.charAt(start + i) !== suffix[i]) return false;
    }
    // j is the index of the character before the suffix.
    this.j = start - 1;
    return true;
  }

  /**
   * Java's wordInDict caches a successful non-exception lookup into
   * matchedEntry, which is what makes the rule's early return visible to the
   * caller. Without this the stem is never marked as found.
   */
  private wordInDict(): DictEntry | null {
    if (this.matched) return { root: this.matchedRoot, exception: false };
    const entry = this.dict.entry(this.word.toString());
    if (entry !== null && !entry.exception) {
      this.matched = true;
      this.matchedRoot = entry.root;
    }
    return entry;
  }

  private lookup(): boolean {
    const entry = this.dict.entry(this.word.toString());
    this.matched = entry !== null;
    this.matchedRoot = entry?.root ?? null;
    return this.matched;
  }

  private setSuffix(suffix: string): void {
    this.word.setLength(this.j + 1);
    this.word.append(suffix);
    this.k = this.j + suffix.length;
  }

  private isVowel(i: number): boolean {
    return !this.isCons(i);
  }

  private isCons(i: number): boolean {
    const ch = this.word.charAt(i);
    if (ch === "a" || ch === "e" || ch === "i" || ch === "o" || ch === "u") return false;
    // 'y' is a vowel unless it follows a vowel (so "try" has one, "toy" does not).
    if (ch !== "y" || i === 0) return true;
    return !this.isCons(i - 1);
  }

  private doubleC(i: number): boolean {
    if (i < 1) return false;
    if (this.word.charAt(i) !== this.word.charAt(i - 1)) return false;
    return this.isCons(i);
  }

  private vowelInStem(): boolean {
    for (let i = 0; i < this.j + 1; i++) if (this.isVowel(i)) return true;
    return false;
  }

  private penultChar(): string {
    return this.word.charAt(this.k - 1);
  }

  // ------------------------------------------------------------------ rules

  private plural(): void {
    if (this.word.charAt(this.k) !== "s") return;
    if (this.endsIn("i", "e", "s")) {
      this.word.setLength(this.j + 3);
      this.k--;
      if (this.lookup()) return;
      this.k++;
      this.word.write("s");
      this.setSuffix("y");
      this.lookup();
      return;
    }
    if (this.endsIn("e", "s")) {
      this.word.setLength(this.j + 2);
      this.k--;
      const tryE =
        this.j > 0 && !(this.word.charAt(this.j) === "s" && this.word.charAt(this.j - 1) === "s");
      if (tryE && this.lookup()) return;
      this.word.setLength(this.j + 1);
      this.k--;
      if (this.lookup()) return;
      this.word.write("e");
      this.k++;
      if (!tryE) this.lookup();
      return;
    }
    if (this.word.length > 3 && this.penultChar() !== "s" && !this.endsIn("o", "u", "s")) {
      this.word.setLength(this.k);
      this.k--;
      this.lookup();
    }
  }

  private pastTense(): void {
    if (this.word.length <= 4) return;
    if (this.endsIn("i", "e", "d")) {
      this.word.setLength(this.j + 3);
      this.k--;
      if (this.lookup()) return;
      this.k++;
      this.word.write("d");
      this.setSuffix("y");
      this.lookup();
      return;
    }
    if (this.endsIn("e", "d") && this.vowelInStem()) {
      this.word.setLength(this.j + 2);
      this.k = this.j + 1;
      const entry = this.wordInDict();
      if (entry !== null && !entry.exception) return;

      this.word.setLength(this.j + 1);
      this.k = this.j;
      if (this.lookup()) return;

      if (this.doubleC(this.k)) {
        this.word.setLength(this.k);
        this.k--;
        if (this.lookup()) return;
        this.word.write(this.word.charAt(this.k));
        this.k++;
        this.lookup();
        return;
      }

      if (this.word.charAt(0) === "u" && this.word.charAt(1) === "n") {
        this.word.write("e");
        this.word.write("d");
        this.k += 2;
        return;
      }

      this.word.setLength(this.j + 1);
      this.word.write("e");
      this.k = this.j + 1;
    }
  }

  private aspect(): void {
    if (this.word.length <= 5) return;
    if (!this.endsIn("i", "n", "g") || !this.vowelInStem()) return;

    this.word.setCharAt(this.j + 1, "e");
    this.word.setLength(this.j + 2);
    this.k = this.j + 1;
    const entry = this.wordInDict();
    if (entry !== null && !entry.exception) return;

    this.word.setLength(this.k);
    this.k--;
    if (this.lookup()) return;

    if (this.doubleC(this.k)) {
      this.k--;
      this.word.setLength(this.k + 1);
      if (this.lookup()) return;
      this.word.write(this.word.charAt(this.k));
      this.k++;
      this.lookup();
      return;
    }

    if (this.j > 0 && this.isCons(this.j) && this.isCons(this.j - 1)) {
      this.k = this.j;
      this.word.setLength(this.k + 1);
      return;
    }

    this.word.setLength(this.j + 1);
    this.word.write("e");
    this.k = this.j + 1;
  }

  private ityEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("i", "t", "y")) return;

    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    this.word.write("e");
    this.k = this.j + 1;
    if (this.lookup()) return;

    this.word.setCharAt(this.j + 1, "i");
    this.word.append("ty");
    this.k = oldK;

    if (this.j > 0 && this.word.charAt(this.j - 1) === "i" && this.word.charAt(this.j) === "l") {
      this.word.setLength(this.j - 1);
      this.word.append("le");
      this.k = this.j;
      this.lookup();
      return;
    }
    if (this.j > 0 && this.word.charAt(this.j - 1) === "i" && this.word.charAt(this.j) === "v") {
      this.word.setLength(this.j + 1);
      this.word.write("e");
      this.k = this.j + 1;
      this.lookup();
      return;
    }
    if (this.j > 0 && this.word.charAt(this.j - 1) === "a" && this.word.charAt(this.j) === "l") {
      this.word.setLength(this.j + 1);
      this.k = this.j;
      this.lookup();
      return;
    }
    if (this.lookup()) return;
    this.word.setLength(this.j + 1);
    this.k = this.j;
  }

  private nceEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("n", "c", "e")) return;
    const ch = this.word.charAt(this.j);
    if (ch !== "e" && ch !== "a") return;

    this.word.setLength(this.j);
    this.word.write("e");
    this.k = this.j;
    if (this.lookup()) return;

    this.word.setLength(this.j);
    this.k = this.j - 1;
    if (this.lookup()) return;

    this.word.write(ch);
    this.word.append("nce");
    this.k = oldK;
  }

  private nessEndings(): void {
    if (!this.endsIn("n", "e", "s", "s")) return;
    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.word.charAt(this.j) === "i") this.word.setCharAt(this.j, "y");
    this.lookup();
  }

  private ismEndings(): void {
    if (!this.endsIn("i", "s", "m")) return;
    this.word.setLength(this.j + 1);
    this.k = this.j;
    this.lookup();
  }

  private mentEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("m", "e", "n", "t")) return;
    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;
    this.word.append("ment");
    this.k = oldK;
  }

  private izeEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("i", "z", "e")) return;
    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    this.word.write("i");
    if (this.doubleC(this.j)) {
      this.word.setLength(this.j);
      this.k = this.j - 1;
      if (this.lookup()) return;
      this.word.write(this.word.charAt(this.j - 1));
    }
    this.word.setLength(this.j + 1);
    this.word.write("e");
    this.k = this.j + 1;
    if (this.lookup()) return;
    this.word.setLength(this.j + 1);
    this.word.append("ize");
    this.k = oldK;
  }

  private ncyEndings(): void {
    if (!this.endsIn("n", "c", "y")) return;
    const ch = this.word.charAt(this.j);
    if (ch !== "e" && ch !== "a") return;
    this.word.setCharAt(this.j + 2, "t");
    this.word.setLength(this.j + 3);
    this.k = this.j + 2;
    if (this.lookup()) return;
    this.word.setCharAt(this.j + 2, "c");
    this.word.write("e");
    this.k = this.j + 3;
    this.lookup();
  }

  private bleEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("b", "l", "e")) return;
    const ch = this.word.charAt(this.j);
    if (ch !== "a" && ch !== "i") return;

    this.word.setLength(this.j);
    this.k = this.j - 1;
    if (this.lookup()) return;

    if (this.doubleC(this.k)) {
      this.word.setLength(this.k);
      this.k--;
      if (this.lookup()) return;
      this.k++;
      this.word.write(this.word.charAt(this.k - 1));
    }
    this.word.setLength(this.j);
    this.word.write("e");
    this.k = this.j;
    if (this.lookup()) return;

    this.word.setLength(this.j);
    this.word.append("ate");
    this.k = this.j + 2;
    if (this.lookup()) return;

    this.word.setLength(this.j);
    this.word.write(ch);
    this.word.append("ble");
    this.k = oldK;
  }

  private icEndings(): void {
    if (!this.endsIn("i", "c")) return;
    this.word.setLength(this.j + 3);
    this.word.append("al");
    this.k = this.j + 4;
    if (this.lookup()) return;

    this.word.setCharAt(this.j + 1, "y");
    this.word.setLength(this.j + 2);
    this.k = this.j + 1;
    if (this.lookup()) return;

    this.word.setCharAt(this.j + 1, "e");
    if (this.lookup()) return;

    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    this.word.append("ic");
    this.k = this.j + 2;
  }

  private ionEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("i", "o", "n")) return;

    if (this.endsIn("i", "z", "a", "t", "i", "o", "n")) {
      this.word.setLength(this.j + 3);
      this.word.write("e");
      this.k = this.j + 3;
      this.lookup();
      return;
    }

    if (this.endsIn("i", "t", "i", "o", "n")) {
      this.word.setLength(this.j + 1);
      this.word.write("e");
      this.k = this.j + 1;
      if (this.lookup()) return;
      this.word.setLength(this.j + 1);
      this.word.append("ition");
      this.k = oldK;
    } else if (this.endsIn("a", "t", "i", "o", "n")) {
      this.word.setLength(this.j + 3);
      this.word.write("e");
      this.k = this.j + 3;
      if (this.lookup()) return;

      this.word.setLength(this.j + 1);
      this.word.write("e");
      this.k = this.j + 1;
      if (this.lookup()) return;

      this.word.setLength(this.j + 1);
      this.k = this.j;
      if (this.lookup()) return;

      this.word.setLength(this.j + 1);
      this.word.append("ation");
      this.k = oldK;
    }

    if (this.endsIn("i", "c", "a", "t", "i", "o", "n")) {
      this.word.setLength(this.j + 1);
      this.word.write("y");
      this.k = this.j + 1;
      if (this.lookup()) return;
      this.word.setLength(this.j + 1);
      this.word.append("ication");
      this.k = oldK;
    }

    this.j = this.k - 3;
    this.word.setLength(this.j + 1);
    this.word.write("e");
    this.k = this.j + 1;
    if (this.lookup()) return;

    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    this.word.setLength(this.j + 1);
    this.word.append("ion");
    this.k = oldK;
  }

  private erOrEndings(): void {
    const oldK = this.k;
    if (this.word.charAt(this.k) !== "r") return;

    if (this.endsIn("i", "z", "e", "r")) {
      this.word.setLength(this.j + 4);
      this.k = this.j + 3;
      this.lookup();
      return;
    }

    if (this.endsIn("e", "r") || this.endsIn("o", "r")) {
      const ch = this.word.charAt(this.j + 1);
      if (this.doubleC(this.j)) {
        this.word.setLength(this.j);
        this.k = this.j - 1;
        if (this.lookup()) return;
        this.word.write(this.word.charAt(this.j - 1));
      }
      if (this.word.charAt(this.j) === "i") {
        this.word.setCharAt(this.j, "y");
        this.word.setLength(this.j + 1);
        this.k = this.j;
        if (this.lookup()) return;
        this.word.setCharAt(this.j, "i");
        this.word.write("e");
      }
      if (this.word.charAt(this.j) === "e") {
        this.word.setLength(this.j);
        this.k = this.j - 1;
        if (this.lookup()) return;
        this.word.write("e");
      }
      this.word.setLength(this.j + 2);
      this.k = this.j + 1;
      if (this.lookup()) return;

      this.word.setLength(this.j + 1);
      this.k = this.j;
      if (this.lookup()) return;

      this.word.write("e");
      this.k = this.j + 1;
      if (this.lookup()) return;

      this.word.setLength(this.j + 1);
      this.word.write(ch);
      this.word.write("r");
      this.k = oldK;
    }
  }

  private lyEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("l", "y")) return;

    this.word.setCharAt(this.j + 2, "e");
    if (this.lookup()) return;
    this.word.setCharAt(this.j + 2, "y");

    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    if (this.j > 0 && this.word.charAt(this.j - 1) === "a" && this.word.charAt(this.j) === "l") {
      return;
    }

    this.word.append("ly");
    this.k = oldK;

    if (this.j > 0 && this.word.charAt(this.j - 1) === "a" && this.word.charAt(this.j) === "b") {
      this.word.setCharAt(this.j + 2, "e");
      this.k = this.j + 2;
      return;
    }

    if (this.word.charAt(this.j) === "i") {
      this.word.setLength(this.j);
      this.word.write("y");
      this.k = this.j;
      if (this.lookup()) return;
      this.word.setLength(this.j);
      this.word.append("ily");
      this.k = oldK;
    }

    this.word.setLength(this.j + 1);
    this.k = this.j;
  }

  private alEndings(): void {
    const oldK = this.k;
    if (this.word.length < 4) return;
    if (!this.endsIn("a", "l")) return;

    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    if (this.doubleC(this.j)) {
      this.word.setLength(this.j);
      this.k = this.j - 1;
      if (this.lookup()) return;
      this.word.write(this.word.charAt(this.j - 1));
    }

    this.word.setLength(this.j + 1);
    this.word.write("e");
    this.k = this.j + 1;
    if (this.lookup()) return;

    this.word.setLength(this.j + 1);
    this.word.append("um");
    this.k = this.j + 2;
    if (this.lookup()) return;

    this.word.setLength(this.j + 1);
    this.word.append("al");
    this.k = oldK;

    if (this.j > 0 && this.word.charAt(this.j - 1) === "i" && this.word.charAt(this.j) === "c") {
      this.word.setLength(this.j - 1);
      this.k = this.j - 2;
      if (this.lookup()) return;

      this.word.setLength(this.j - 1);
      this.word.write("y");
      this.k = this.j - 1;
      if (this.lookup()) return;

      this.word.setLength(this.j - 1);
      this.word.append("ic");
      this.k = this.j;
      this.lookup();
      return;
    }

    if (this.word.charAt(this.j) === "i") {
      this.word.setLength(this.j);
      this.k = this.j - 1;
      if (this.lookup()) return;
      this.word.append("ial");
      this.k = oldK;
      this.lookup();
    }
  }

  private iveEndings(): void {
    const oldK = this.k;
    if (!this.endsIn("i", "v", "e")) return;

    this.word.setLength(this.j + 1);
    this.k = this.j;
    if (this.lookup()) return;

    this.word.write("e");
    this.k = this.j + 1;
    if (this.lookup()) return;

    this.word.setLength(this.j + 1);
    this.word.append("ive");
    if (this.j > 0 && this.word.charAt(this.j - 1) === "a" && this.word.charAt(this.j) === "t") {
      this.word.setCharAt(this.j - 1, "e");
      this.word.setLength(this.j);
      this.k = this.j - 1;
      if (this.lookup()) return;
      this.word.setLength(this.j - 1);
      if (this.lookup()) return;
      this.word.append("ative");
      this.k = oldK;
    }

    this.word.setCharAt(this.j + 2, "o");
    this.word.setCharAt(this.j + 3, "n");
    if (this.lookup()) return;
    this.word.setCharAt(this.j + 2, "v");
    this.word.setCharAt(this.j + 3, "e");
    this.k = oldK;
  }
}
