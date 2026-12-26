/** От услышанных слов к песне: строки по паузам, части по повторам, время для каждой строки. */

import { bestCuts, breakScore } from "./split";
import { findStructure } from "./structure";
import { editDistance, normalize, tidyLine } from "./text";
import type { Draft, Word } from "./types";

export interface SungLine {
  text: string;
  /** Слова [from, to). */
  from: number;
  to: number;
  /** Пауза перед строкой, с. */
  gap: number;
}

const IDEAL = 26; // середина обычной длины строк в образце

export function linesFromWords(words: Word[], max: number): SungLine[] {
  if (!words.length) return [];
  const ends = [0];
  for (const w of words) ends.push(ends[ends.length - 1]! + w.w.length + 1);
  const gap = (i: number) => (i > 0 ? Math.max(0, words[i]!.s - words[i - 1]!.e) : 0);
  // Паузы меряем темпом самой песни: в медленной секунда — это ещё середина строки.
  const pauses = words.map((_, i) => gap(i)).filter((g) => g >= 0.3).sort((a, b) => a - b);
  const typical = Math.max(0.6, pauses[Math.floor(pauses.length * 0.75)] ?? 0);
  const score = (i: number) => {
    const [a, b] = [words[i - 1]!.w, words[i]!.w];
    const sentence = /^\p{Lu}/u.test(b) && !/[.!?…]$/.test(a) && !/^(Ты|Те|Тво|Он|Его|Бог|Госп|Иис|Хрис|Дух|Сен|Сен|Құдай|Иса)/u.test(b) ? 0.8 : 0;
    return breakScore(a, b) + 2.2 * Math.min(gap(i) / typical, 1.6) + sentence;
  };
  const scores = words.map((_, i) => (i ? score(i) : 0));
  const cuts = bestCuts(words.length, (a, b) => {
    const length = ends[b]! - ends[a]! - 1;
    if (length > max && b - a > 1) return Infinity;
    return ((length - IDEAL) / IDEAL) ** 2 * 2.5 + 2.5 - (b < words.length ? scores[b]! : 0);
  });
  return cuts.map((to, i) => {
    const from = cuts[i - 1] ?? 0;
    const text = words.slice(from, to).map((w) => w.w).join(" ");
    return { text: tidyLine(text), from, to, gap: gap(from) };
  });
}

/** Пары «слово — слово» при лучшем совмещении двух последовательностей; -1, если пары нет. */
function pair(a: string[], b: string[]): number[] {
  const cache = new Map<string, number>();
  const cost = (x: string, y: string) => {
    if (x === y) return 0;
    const key = `${x}\n${y}`;
    let c = cache.get(key);
    if (c === undefined) {
      const d = editDistance(x, y) / Math.max(x.length, y.length, 1);
      cache.set(key, (c = d <= 0.5 ? d : 1.7));
    }
    return c;
  };
  const w = b.length + 1;
  const total = new Float32Array((a.length + 1) * w);
  for (let j = 1; j < w; j++) total[j] = j;
  for (let i = 1; i <= a.length; i++) {
    total[i * w] = i;
    for (let j = 1; j < w; j++) {
      total[i * w + j] = Math.min(total[(i - 1) * w + j - 1]! + cost(a[i - 1]!, b[j - 1]!), total[(i - 1) * w + j]! + 1, total[i * w + j - 1]! + 1);
    }
  }
  const out = new Array<number>(a.length).fill(-1);
  for (let i = a.length, j = b.length; i > 0 && j > 0; ) {
    const here = total[i * w + j]!;
    if (Math.abs(here - total[(i - 1) * w + j - 1]! - cost(a[i - 1]!, b[j - 1]!)) < 1e-3) out[--i] = --j;
    else if (Math.abs(here - total[(i - 1) * w + j]! - 1) < 1e-3) i--;
    else j--;
  }
  return out;
}

const letters = (word: string) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** Один и тот же текст спет несколько раз: ошибки у каждого раза свои, верное слово повторяется. */
function agree(takes: Word[][]): Word[] {
  const plain = takes.map((t) => t.map((w) => normalize(w.w)));
  const pairs = takes.map((_, i) => plain.map((other, j) => (i === j ? plain[i]!.map((_, k) => k) : pair(plain[i]!, other))));
  const closeness = pairs.map((p, i) => {
    let hits = 0;
    p.forEach((row, j) => row.forEach((at, k) => at >= 0 && plain[j]![at] === plain[i]![k] && hits++));
    return hits / plain[i]!.length + takes[i]!.reduce((s, w) => s + w.p, 0) / takes[i]!.length / 10;
  });
  const base = closeness.indexOf(Math.max(...closeness));
  return takes[base]!.map((word, k) => {
    const votes = new Map<string, { count: number; p: number; w: Word }>();
    pairs[base]!.forEach((row, j) => {
      const other = row[k]! >= 0 ? takes[j]![row[k]!]! : undefined;
      if (!other) return;
      const key = letters(other.w).toLowerCase();
      const v = votes.get(key) ?? { count: 0, p: 0, w: other };
      votes.set(key, { count: v.count + 1, p: Math.max(v.p, other.p), w: v.w });
    });
    const own = votes.get(letters(word.w).toLowerCase());
    const best = [...votes.values()].sort((x, y) => y.count - x.count || y.p - x.p)[0];
    if (!own || !best || best === own || (best.count === own.count && best.p < own.p + 0.15)) return word;
    return { ...word, w: word.w.replace(letters(word.w), letters(best.w.w)), p: best.p };
  });
}

export function draftFromWords(words: Word[], max: number): Draft {
  const lines = linesFromWords(words, max);
  const segments = findStructure(lines.map((l) => l.text), lines.map((l) => l.gap));
  const groups = [...new Set(segments.map((s) => s.group))];
  const parts = groups.map((g) => {
    const same = segments.filter((s) => s.group === g);
    const takes = same.map((s) => words.slice(lines[s.from]!.from, lines[s.to - 1]!.to));
    const text = same.length > 1 ? linesFromWords(agree(takes), max).map((l) => l.text) : lines.slice(same[0]!.from, same[0]!.to).map((l) => l.text);
    return { kind: same[0]!.kind, lines: text };
  });
  return { parts, order: segments.map((s) => groups.indexOf(s.group)) };
}

export interface TimedToken {
  text: string;
  s?: number;
  e?: number;
  /** Уверенность распознавания; нет, если слово исправили или дописали. */
  p?: number;
}

export interface TimedLine {
  s?: number;
  e?: number;
  tokens: TimedToken[];
}

/** Время для строк исправленного текста: сопоставляет их со словами записи. */
export function alignWords(lines: string[], words: Word[]): TimedLine[] {
  const tokens = lines.map((l) => l.split(/\s+/).filter(Boolean));
  const spoken = tokens.flat().filter((t) => normalize(t));
  const pairs = words.length ? pair(spoken.map(normalize), words.map((w) => normalize(w.w))) : [];
  let at = 0;
  return tokens.map((row) => {
    const timed = row.map((text): TimedToken => {
      const plain = normalize(text);
      const word = plain ? words[pairs[at++] ?? -1] : undefined;
      if (!word) return { text };
      return { text, s: word.s, e: word.e, p: normalize(word.w) === plain ? word.p : undefined };
    });
    const known = timed.filter((t) => t.s !== undefined);
    return { ...(known.length > 0 && { s: known[0]!.s, e: known[known.length - 1]!.e }), tokens: timed };
  });
}
