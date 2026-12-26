/** Разбор готового текста: метки частей, ссылки на припев, повторы, аккорды. */

import { partNames } from "./labels";
import { classify, findStructure, sameBlock } from "./structure";
import { tidyLine } from "./text";
import type { Draft, DraftPart, PartKind } from "./types";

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

/** Строки без аккордов, с раскрытыми повторами. Пустая строка остаётся пустой. */
function rows(text: string): string[] {
  const out: string[] = [];
  let open = -1;
  for (const raw of text.replace(/\r\n?|[\u2028\u2029\v\f]/g, "\n").split("\n")) {
    let line = raw.replace(INLINE_CHORD, "").replace(/[\t\u00a0]+/g, " ").trim();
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
  const labels = text.map((l) => (l ? readLabel(l) : null));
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
  return { ...(title && { title }), ...collect(blocks) };
}

function unlabeled(text: string[]): Draft {
  let blocks: string[][] = [[]];
  for (const line of text.map(tidyLine)) {
    if (line) blocks[blocks.length - 1]!.push(line);
    else if (blocks[blocks.length - 1]!.length) blocks.push([]);
  }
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
  return { ...(title && { title }), parts: unique.map((lines, g) => ({ kind: kinds.get(g)!, lines })), order };
}

export function parseLyrics(text: string): Draft {
  const lines = rows(text);
  return lines.some((l) => l && readLabel(l)) ? labeled(lines) : unlabeled(lines);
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
