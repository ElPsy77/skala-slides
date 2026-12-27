/** Разбор готового текста: метки частей, ссылки на припев, повторы, аккорды. */

import { partNames } from "./labels";
import { classify, findStructure, sameBlock } from "./structure";
import { normalize, tidyLine } from "./text";
import type { Draft, DraftPart, PartKind } from "./types";

// TODO: читать и писать OpenLyrics, общий формат OpenLP и Quelea: docs/ROADMAP.md, раздел 7.5

export interface Label {
  kind: PartKind | "skip";
  /** Слово автора, если оно отличается от обычного: «Мост» вместо «Бридж». */
  label?: string;
  n?: number;
  /** «1/2»: какой это слайд части и сколько их. */
  piece?: [number, number];
  times: number;
  rest: string;
}

const NAMES: [string, Label["kind"], string?][] = [
  ["пред[- ]?припев|pre[- ]?chorus", "prechorus"],
  ["распевка", "prechorus", "Распевка"],
  ["куплет|купл|запев|verse|шумақ", "verse"],
  ["припев|chorus|refrain|рефрен|қайырмасы|қайырма|пр(?=[.:])", "chorus"],
  ["мост|көпір", "bridge", "Мост"],
  ["бридж|bridge", "bridge"],
  ["вступление|интро|intro|кіріспе", "intro"],
  ["кода|coda", "outro", "Кода"],
  ["концовка|окончание|аутро|outro|ending|қорытынды", "outro"],
  ["тэг|тег|tag", "outro", "Тег"],
  ["проигрыш|инструментал|соло|интерлюдия|instrumental|interlude|solo", "skip"],
];
const X = "[xх×*]";
const TIMES = `[(\\[]?\\s*(?:${X}\\s*(\\d{1,2})|(\\d{1,2})\\s*(?:раза?|рет|р\\.?|times|${X}))(?!\\p{L})\\s*[)\\]]?`;
const LABEL = new RegExp(
  `^[\\[({*#\\s]*(?:(\\d{1,2})(?:\\s*-?\\s*(?:ый|ой|й|ші|шы))?[\\s.)-]*)?(${NAMES.map((x) => `(?:${x[0]})`).join("|")})(?!\\p{L})[.\\s]*` +
    `(?:№?\\s*(\\d{1,2})(?!\\d|\\s*(?:раз|рет|р(?!\\p{L})|times|${X}))(?:\\s*/\\s*(\\d{1,2}))?)?\\s*([\\])}*]*)\\s*(?:${TIMES})?\\s*([\\])}*]*)\\s*([:.]?)\\s*(.*)$`,
  "iu",
);
const ONLY_TIMES = new RegExp(`^${TIMES}\\s*[.:]?$`, "iu");
const TIMES_AT_END = new RegExp(`^(.*\\p{L}.*?)[\\s,.;!?—-]*(?<![\\p{L}\\d])${TIMES}\\s*[.]?$`, "iu");

export function readLabel(line: string): Label | null {
  const m = LABEL.exec(line.trim());
  if (!m) return null;
  const [, before, word, after, of, close1, x1, x2, close2, colon, tail] = m;
  let rest = tail ?? "";
  let times = Number(x1 ?? x2 ?? 1);
  if (rest && colon !== ":" && !/\]/.test(`${close1}${close2}`)) return null;
  const again = ONLY_TIMES.exec(rest);
  if (again) [times, rest] = [Number(again[1] ?? again[2]), ""];
  const name = NAMES.find((x) => new RegExp(`^(?:${x[0].replace("(?=[.:])", "")})$`, "iu").test(word!))!;
  const n = before ?? (of ? undefined : after);
  return {
    kind: name[1],
    ...(name[2] && { label: name[2] }),
    ...(n && { n: Number(n) }),
    ...(of && { piece: [Number(after), Number(of)] as [number, number] }),
    times: Math.min(Math.max(1, times), 20),
    rest,
  };
}

const CHORD = "[A-H](?:#|b|♯|♭)?(?:maj|min|dim|aug|sus|add|m|M|\\+|°)?\\d{0,2}(?:(?:sus|add|maj|b|#)\\d{1,2})?(?:\\([^)\\s]*\\))?(?:/[A-H](?:#|b)?)?";
const CHORD_LINE = new RegExp(`^(?:${CHORD}|[|/:.\\-–—%()]+|${X}?\\d+${X}?)(?:\\s+(?:${CHORD}|[|/:.\\-–—%()]+|${X}?\\d+${X}?))*$`, "u");
const INLINE_CHORD = new RegExp(`\\[${CHORD}\\]`, "gu");

/** Файлы .lrc: время перед строкой и сведения о записи. */
const LRC_TIME = /^\s*(?:\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]\s*)+/;
const LRC_ABOUT = /^\s*\[(?:ti|ar|al|au|by|re|ve|la|tool|offset|length):.*\]\s*$/i;
const LRC_TITLE = /^\s*\[ti:\s*(.*?)\s*\]/im;

/** Одинаковые концы строк и буквы одним знаком: в тексте из PDF «й» бывает из двух. */
const plainText = (text: string) => text.normalize("NFC").replace(/\r\n?|[\u2028\u2029\v]/g, "\n");

/** Строки без аккордов, с раскрытыми повторами. Пустая строка остаётся пустой. */
function rows(text: string): string[] {
  const out: string[] = [];
  let open = -1;
  for (const raw of plainText(text).replace(/\f/g, "\n").split("\n")) {
    if (LRC_ABOUT.test(raw)) continue;
    let line = raw.replace(LRC_TIME, "").replace(INLINE_CHORD, "").replace(/[\t\u00a0]+/g, " ").trim();
    if (!line) {
      if (!raw.trim()) out.push("");
      continue;
    }
    if (CHORD_LINE.test(line) && /[A-H]/.test(line)) continue;
    if (/^[|/]{1,2}\s*:/.test(line)) {
      open = out.length;
      line = line.replace(/^[|/]{1,2}\s*:\s*/, "");
    }
    const end = new RegExp(`\\s*:\\s*[|/]{1,2}\\s*(?:${TIMES})?$`, "iu").exec(line);
    if (end && open >= 0) {
      out.push(line.slice(0, end.index));
      const block = out.slice(open);
      for (let k = 1; k < Math.min(Number(end[1] ?? end[2] ?? 2), 12); k++) out.push(...block);
      open = -1;
      continue;
    }
    const many = readLabel(line) ? null : TIMES_AT_END.exec(line);
    if (many) for (let k = 0; k < Math.min(Number(many[2] ?? many[3]), 12); k++) out.push(many[1]!);
    else out.push(line);
  }
  return out;
}

const NUMBER = /^(\d{1,2})\s*[.)](?:\s+(\S.*))?$/;
/** Куплеты с номерами, как в сборниках: «1. Утро встаёт». Номер отдельной строки в счёт не идёт, нужен ряд 1, 2… в началах частей. */
function numbers(lines: string[]): Map<number, { n: number; rest: string }> {
  const out = new Map<number, { n: number; rest: string }>();
  lines.forEach((line, i) => {
    const m = i === 0 || !lines[i - 1] ? NUMBER.exec(line) : null;
    if (m && Number(m[1]) === out.size + 1) out.set(i, { n: out.size + 1, rest: m[2] ?? "" });
  });
  return out.size > 1 ? out : new Map();
}

interface Block {
  kind: PartKind;
  label?: string;
  n?: number;
  times: number;
  named: boolean;
  lines: string[];
}

function collect(blocks: Block[]): Draft {
  const parts: DraftPart[] = [];
  const numbers: (number | undefined)[] = [];
  const order: number[] = [];
  for (const b of blocks) {
    let at = -1;
    if (b.lines.length) at = parts.findIndex((p) => p.kind === b.kind && sameBlock(p.lines, b.lines));
    else {
      const like = (test: (p: DraftPart, i: number) => boolean) => parts.findLastIndex((p, i) => p.kind === b.kind && test(p, i));
      if (b.n) at = like((_, i) => numbers[i] === b.n);
      if (at < 0) at = like((p) => p.label === b.label);
      if (at < 0) at = like(() => true);
    }
    if (at < 0) {
      if (!b.lines.length) continue;
      at = parts.push({ kind: b.kind, ...(b.label && { label: b.label }), lines: b.lines }) - 1;
      numbers.push(b.n);
    }
    for (let k = 0; k < b.times; k++) order.push(at);
  }
  return { parts, order };
}

function labeled(text: string[]): Draft {
  const count = numbers(text);
  const labels = text.map((l, i): Label | null => (count.has(i) ? { kind: "verse", times: 1, ...count.get(i)! } : l ? readLabel(l) : null));
  const versesNamed = labels.some((l) => l?.kind === "verse");
  const blocks: Block[] = [];
  let now: Block | null = null;
  const known = (kind: PartKind) => blocks.some((b) => b !== now && b.kind === kind && b.lines.length > 0);
  text.forEach((line, i) => {
    const label = labels[i];
    if (label) {
      now = null;
      if (label.kind === "skip") return;
      now = { kind: label.kind, label: label.label, n: label.n, times: label.times, named: true, lines: label.rest ? [label.rest] : [] };
      blocks.push(now);
    } else if (!line) {
      if (now && !(now.named && versesNamed) && (now.lines.length || known(now.kind))) now = null;
    } else if (now && ONLY_TIMES.test(line)) {
      const m = ONLY_TIMES.exec(line)!;
      now.times = Math.min(Number(m[1] ?? m[2]), 20);
    } else {
      if (!now) blocks.push((now = { kind: "verse", times: 1, named: false, lines: [] }));
      now.lines.push(line);
    }
  });
  const first = blocks[0];
  const title = first && !first.named && first.lines.length === 1 && blocks.length > 1 ? tidyLine(blocks.shift()!.lines[0]!) : undefined;
  for (const b of blocks) b.lines = b.lines.map(tidyLine).filter(Boolean);
  return { ...(title && { title }), named: true, ...collect(blocks) };
}

function unlabeled(text: string[]): Draft {
  let blocks: string[][] = [[]];
  const count = numbers(text);
  const verses = new Set<string[]>();
  text.forEach((raw, i) => {
    const line = tidyLine(count.get(i)?.rest ?? raw);
    if (!raw && blocks[blocks.length - 1]!.length) blocks.push([]);
    if (count.has(i)) verses.add(blocks[blocks.length - 1]!);
    if (line) blocks[blocks.length - 1]!.push(line);
  });
  blocks = blocks.filter((b) => b.length);
  if (!blocks.length) return { parts: [], order: [] };
  if (blocks.length > 3 && blocks.filter((b) => b.length === 1).length > blocks.length / 2) blocks = [blocks.flat()];
  let title: string | undefined;
  if (blocks.length > 2 && blocks[0]!.length === 1) title = blocks.shift()![0];
  if (blocks.length === 1) {
    const lines = blocks[0]!;
    blocks = findStructure(lines).map((s) => lines.slice(s.from, s.to));
  }
  const unique: string[][] = [];
  const order = blocks.map((b) => {
    const at = unique.findIndex((u) => sameBlock(u, b));
    return at >= 0 ? at : unique.push(b) - 1;
  });
  const kinds = classify(order, (g) => unique[g]!.length);
  unique.forEach((b, g) => verses.has(b) && kinds.set(g, "verse"));
  return { ...(title && { title }), parts: unique.map((lines, g) => ({ kind: kinds.get(g)!, lines })), order };
}

export function parseLyrics(text: string): Draft {
  const lines = rows(text);
  const title = LRC_TITLE.exec(text)?.[1];
  return { ...(lines.some((l) => l && readLabel(l)) ? labeled(lines) : unlabeled(lines)), ...(title && { title: tidyLine(title) }) };
}

const RULE = /^\s*([-–—_=*~#•])(?:\s*\1){2,}\s*$/u;
const SONG_NUMBER = /^\s*(?:песня|song|ән)\s*(?:№\s*)?\d{1,3}\s*(?:[.:)]\s*(.*))?$/iu;

/** Несколько песен, вставленных одним текстом. Это предположение: где кончается одна и начинается другая, подтверждает человек.
 *  Признаки по убыванию надёжности: черта, «Песня 2», снова начавшийся первый куплет, широкий пробел между песнями. */
export function splitSongs(text: string): string[] {
  const lines = plainText(text).replace(/\f/g, "\n---\n").split("\n");
  const trimmed = (list: string[]) => list.join("\n").replace(/^(?:[^\S\n]*\n)+|\s+$/g, "");
  const pieces = (starts: number[], drop = 0) => [0, ...starts].map((from, i) => trimmed(lines.slice(from + (i ? drop : 0), starts[i]))).filter(Boolean);
  const where = (test: (line: string, i: number) => boolean) => lines.flatMap((l, i) => (test(l, i) ? [i] : []));

  const rules = pieces(where((l) => RULE.test(l)), 1);
  if (rules.length > 1) return rules;

  const numbered = where((l) => SONG_NUMBER.test(l));
  if (numbered.length > 1) {
    for (const i of numbered) lines[i] = SONG_NUMBER.exec(lines[i]!)![1] ?? "";
    return pieces(numbered);
  }

  const next = (i: number) => lines.findIndex((l, k) => k > i && l.trim());
  const firsts = where((l, i) => {
    const label = l.trim() ? readLabel(l) : null;
    return label?.kind === "verse" && label.n === 1 && (!!label.rest || (next(i) > i && !readLabel(lines[next(i)]!)));
  });
  const opening = new Set(firsts.map((i) => normalize(readLabel(lines[i]!)!.rest || lines[next(i)]!)));
  if (firsts.length > 1 && opening.size === firsts.length) {
    return pieces(firsts.slice(1).map((i) => {
      // Одинокая строка перед первым куплетом: название этой песни.
      let title = i - 1;
      while (title > 0 && !lines[title]!.trim()) title--;
      return title > 0 && !lines[title - 1]!.trim() && !readLabel(lines[title]!) ? title : i;
    }));
  }

  const blank = (i: number) => lines[i] !== undefined && !lines[i]!.trim();
  const wide = where((l, i) => !!l.trim() && i > 1 && blank(i - 1) && blank(i - 2));
  const narrow = where((l, i) => !!l.trim() && i > 1 && blank(i - 1) && !blank(i - 2));
  if (!narrow.length) return pieces([]);
  const long = (piece: string) => piece.split("\n").filter((l) => l.trim()).length > 1;
  const out: string[] = [];
  let title = "";
  for (const piece of pieces(wide)) {
    if (long(piece)) out.push(title ? `${title}\n\n${piece}` : piece);
    title = long(piece) ? "" : [title, piece].filter(Boolean).join("\n\n");
  }
  if (title && out.length) out[out.length - 1] += `\n\n${title}`;
  return out.length > 1 ? out : pieces([]);
}

/** Черновик обычным текстом с метками: так его удобно править целиком. */
export function draftToText(draft: Draft): string {
  const names = partNames(draft.parts);
  const shown = new Set<number>();
  const blocks = draft.order.map((at) => {
    const first = !shown.has(at);
    shown.add(at);
    return [names[at]!, ...(first ? draft.parts[at]!.lines : [])].join("\n");
  });
  return [...(draft.title ? [draft.title] : []), ...blocks].join("\n\n");
}
