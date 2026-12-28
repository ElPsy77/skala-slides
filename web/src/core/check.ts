/** Сверка готового текста с записью. Главный здесь текст человека: сверка его не меняет, а показывает, где в записи слышно другое.
 *  Что с этим делать, для каждого места решает человек. */

import { follow, type Pair } from "./follow";
import { namesInOrder } from "./labels";
import { detachPart, repeatAfter, type Review, type ReviewPart } from "./review";
import { classify, findStructure } from "./structure";
import { editDistance, sameLetters, similarity, tidyLine } from "./text";
import { uid } from "./project";
import type { PartKind } from "./types";

/** Кусок строки. off: здесь текст и запись расходятся. */
export interface Bit {
  text: string;
  off: boolean;
}
/** same: совпало. unsure: расслышано иначе, но неуверенно. differs: расходится. silent: в записи не слышно. extra: в тексте такой строки нет. */
export type RowState = "same" | "unsure" | "differs" | "silent" | "extra";
export interface Row {
  key: string;
  part: string;
  /** Номер строки в тексте части. Для лишней: после какой она звучит, -1 перед первой. */
  line: number;
  state: RowState;
  /** Человек уже решил оставить как есть. */
  settled: boolean;
  mine: Bit[];
  heard: Bit[];
  /** Какой станет строка, если взять услышанное. Пусто: строка уйдёт. */
  offer: string;
  s?: number;
  e?: number;
  /** Который по счёту повтор части звучит иначе. Нет: все. */
  only?: number;
}
export interface CheckedPart {
  part: string;
  name: string;
  /** Когда часть звучит. */
  times: number[];
  /** Этой части в записи нет совсем. */
  silent: boolean;
  rows: Row[];
}
/** Как части идут в записи, если не так, как в тексте. */
export interface SungOrder {
  key: string;
  names: string[];
  settled: boolean;
  parts: ReviewPart[];
  order: string[];
}
/** Где в записи звучит часть: для дорожки проигрывателя. */
export interface Band {
  occ: string;
  kind: PartKind;
  name: string;
  s: number;
  e: number;
}
export interface Check {
  bands: Band[];
  parts: CheckedPart[];
  /** Сколько мест ждут решения. */
  open: number;
  /** Доля услышанных слов, которые нашлись в тексте. */
  known: number;
  /** Похоже, это запись другой песни. */
  stranger: boolean;
  sung: SungOrder | null;
}

const SURE = 0.6; // с такой уверенности расслышанному слову можно верить
const NEAR_SURE = 0.8; // отличие в одну букву чаще ошибка слуха, чем текста: верим осторожнее
const STRANGER = 0.3; // у чужих песен совпадает меньше десятой доли слов, у своей даже в плохой записи около половины
const PHRASE = 3; // столько слов подряд уже строка, а не возглас
const CLOSE = 0.8; // пауза, после которой слово относится уже к соседней строке, секунды
const WHOLE = 0.6; // доля слов части, при которой считаем, что её спели
const ANYWAY = "чужая запись";

/** Слово со знаками, которые стоят за ним отдельно: «Ты —». */
interface Chunk {
  text: string;
  letters: string;
}
function chunksOf(line: string): Chunk[] {
  const out: Chunk[] = [];
  let lead = "";
  for (const text of line.split(/\s+/).filter(Boolean)) {
    const letters = sameLetters(text);
    const last = out[out.length - 1];
    if (letters) out.push({ text: lead + text, letters });
    else if (last) last.text += ` ${text}`;
    if (letters || last) lead = "";
    else lead += `${text} `;
  }
  return out;
}

/** Место, где строка и запись разошлись. */
interface Gap {
  mine: number[];
  heard: number[];
}
/** Строку спели один раз: какой это повтор части и что услышано. */
interface Take {
  repeat: number;
  pairs: Pair[];
  gaps: Gap[];
}
interface Heard {
  text: string;
  letters: string;
  s: number;
  e: number;
  p: number;
}

const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
const edges = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

export function compare(r: Pick<Review, "parts" | "order" | "words" | "accepted" | "named">): Check {
  const words: Heard[] = (r.words ?? []).map((w) => ({ text: w.w, letters: sameLetters(w.w), s: w.s, e: w.e, p: w.p })).filter((w) => w.letters);
  const none: Check = { bands: [], parts: [], open: 0, known: 0, stranger: false, sung: null };
  if (!words.length) return none;
  const accepted = new Set(r.accepted);
  const names = namesInOrder(r.parts, r.order);
  const parts = [...new Set(r.order.map((o) => o.part))].flatMap((id) => {
    const part = r.parts.find((p) => p.id === id);
    const lines = part ? part.text.split("\n").map((text, line) => ({ line, text, chunks: chunksOf(text) })).filter((l) => l.chunks.length) : [];
    return part && lines.length ? [{ part, lines }] : [];
  });
  if (!parts.length) return none;
  const order = r.order.map((o) => parts.findIndex((p) => p.part.id === o.part)).filter((i) => i >= 0);
  const flat = parts.flatMap((p, part) => p.lines.map((l, k) => ({ part, k, ...l })));
  const same = (line: { chunks: Chunk[] }, p: Pair) => p.mine !== null && p.heard !== null && line.chunks[p.mine]!.letters === words[p.heard]!.letters;

  // --- что и когда спели ---------------------------------------------------------------
  const visits = follow(parts.map((p) => p.lines.map((l) => l.chunks.map((c) => c.letters))), order, words.map((w) => w.letters));
  /** Слова между строками: перед каждой спетой и после последней. */
  const between: number[][] = [[]];
  for (const v of visits) {
    const own = (list: Pair[]) => list.findIndex((p) => p.mine !== null && p.heard !== null);
    const [a, b] = [Math.max(0, own(v.pairs)), v.pairs.length - Math.max(0, own([...v.pairs].reverse()))];
    const [before, after] = [v.pairs.slice(0, a), v.pairs.slice(b)];
    const lost = (list: Pair[]) => list.filter((p) => p.heard === null);
    const loose = (list: Pair[]) => list.flatMap((p) => (p.heard === null ? [] : [p.heard]));
    between[between.length - 1]!.push(...loose(before));
    between.push(loose(after));
    v.pairs = [...lost(before), ...v.pairs.slice(a, b), ...lost(after)];
  }
  // Одно-два слова вплотную к строке принадлежат ей: «в Тебе одном». Дальше это уже возглас или своя строка.
  between.forEach((run, i) => {
    if (!run.length || run.length >= PHRASE) return;
    const [left, right] = [visits[i - 1], visits[i]];
    const last = Math.max(-1, ...(left?.pairs.map((p) => p.heard ?? -1) ?? []));
    const next = right?.pairs.find((p) => p.heard !== null)?.heard ?? -1;
    const toLeft = last < 0 ? Infinity : words[run[0]!]!.s - words[last]!.e;
    const toRight = next < 0 ? Infinity : words[next]!.s - words[run[run.length - 1]!]!.e;
    if (Math.min(toLeft, toRight) <= CLOSE) {
      const pairs = run.map((heard): Pair => ({ mine: null, heard }));
      if (toLeft <= toRight) left!.pairs.push(...pairs);
      else right!.pairs.unshift(...pairs);
    }
    between[i] = [];
  });

  /** Исполнения частей по порядку. */
  const sings: { part: number; repeat: number; lines: Map<number, Pair[]>; last: number }[] = [];
  const singOf: number[] = []; // к какому исполнению относится каждая спетая строка
  const repeats = new Map<number, number>();
  const known = new Set<number>(); // услышанные слова, которые нашлись в тексте
  for (const v of visits) {
    const at = flat[v.line]!;
    let now = sings[sings.length - 1];
    if (!now || now.part !== at.part || at.k < now.last) {
      repeats.set(at.part, (repeats.get(at.part) ?? 0) + 1);
      sings.push((now = { part: at.part, repeat: repeats.get(at.part)!, lines: new Map(), last: at.k }));
    }
    const better = (p: Pair[]) => p.filter((x) => same(at, x)).length;
    const was = now.lines.get(at.k); // строку повторили подряд: судим по тому разу, где слышно лучше
    if (!was || better(v.pairs) > better(was)) now.lines.set(at.k, v.pairs);
    now.last = at.k;
    singOf.push(sings.length - 1);
  }

  // Фраза между строками стоит на месте неуслышанной строки: значит, спели её, но другими словами.
  const extras: { part: number; k: number; run: number[] }[] = [];
  between.forEach((run, i) => {
    if (run.length < PHRASE) return;
    const [a, b] = [sings[singOf[i - 1] ?? -1], sings[singOf[i] ?? -1]];
    const [from, to] = [visits[i - 1] && flat[visits[i - 1]!.line]!.k, visits[i] && flat[visits[i]!.line]!.k];
    const missing = (sing: typeof a, lo: number, hi: number) => (sing ? Array.from({ length: Math.max(0, hi - lo) }, (_, n) => lo + n).filter((k) => !sing.lines.has(k)) : []);
    const inside = a && a === b;
    const tail = a ? missing(a, from! + 1, inside ? to! : parts[a.part]!.lines.length) : [];
    const head = !inside && b && !tail.length ? missing(b, 0, to!) : [];
    const [sing, lines] = tail.length ? [a!, tail] : [b, head];
    if (!lines.length) {
      extras.push(a ? { part: a.part, k: from!, run } : { part: b?.part ?? 0, k: (to ?? 0) - 1, run });
      return;
    }
    let at = 0;
    lines.forEach((k, n) => {
      const size = parts[sing!.part]!.lines[k]!.chunks.length;
      const own = n === lines.length - 1 ? run.slice(at) : run.slice(at, (at += size));
      if (own.length) sing!.lines.set(k, [...parts[sing!.part]!.lines[k]!.chunks.map((_, mine): Pair => ({ mine, heard: null })), ...own.map((heard): Pair => ({ mine: null, heard }))]);
    });
  });

  // --- строка за строкой -----------------------------------------------------------------
  const join = (list: string[]) => list.join("");
  const gapsOf = (line: { chunks: Chunk[] }, pairs: Pair[]): Gap[] => {
    const out: Gap[] = [];
    let open: Gap | null = null;
    for (const p of pairs) {
      if (same(line, p)) {
        open = null;
        continue;
      }
      if (!open) out.push((open = { mine: [], heard: [] }));
      if (p.mine !== null) open.mine.push(p.mine);
      if (p.heard !== null) open.heard.push(p.heard);
    }
    // «Ер деген» и «ердеген»: слова разбиты иначе, а буквы те же.
    return out.filter((g) => join(g.mine.map((i) => line.chunks[i]!.letters)) !== join(g.heard.map((i) => words[i]!.letters)));
  };
  const lettersOf = (g: Gap) => join(g.heard.map((i) => words[i]!.letters));
  const sureOf = (g: Gap) => mean(g.heard.map((i) => words[i]!.p));

  const rowsOf = (part: number, k: number): Row[] => {
    const line = parts[part]!.lines[k]!;
    const id = parts[part]!.part.id;
    const takes: Take[] = sings.filter((x) => x.part === part && x.lines.has(k)).map((x) => ({ repeat: x.repeat, pairs: x.lines.get(k)!, gaps: gapsOf(line, x.lines.get(k)!) }));
    for (const t of takes) {
      const off = new Set(t.gaps.flatMap((g) => g.heard));
      for (const p of t.pairs) if (p.heard !== null && !off.has(p.heard)) known.add(p.heard);
    }
    const key = (heard: string) => `${line.chunks.map((c) => c.letters).join(" ")}~${heard}`;
    const row = (state: RowState, own: Take | undefined, gaps: Gap[], only?: number): Row => {
      const [offMine, offHeard] = [new Set(gaps.flatMap((g) => g.mine)), new Set(gaps.flatMap((g) => g.heard))];
      const spoken = (own?.pairs ?? []).flatMap((p) => (p.heard === null ? [] : [p.heard]));
      // Слово, в котором запись не права, а текст подтверждён другим повтором, показываем как в тексте.
      const quiet = new Map((own?.gaps ?? []).filter((g) => !gaps.includes(g)).flatMap((g) => g.heard.map((h, n): [number, string] => [h, n ? "" : g.mine.map((i) => line.chunks[i]!.text).join(" ")])));
      const id2 = `${key(spoken.map((h) => words[h]!.letters).join(" "))}${only ? `@${only}` : ""}`;
      return {
        key: id2, part: id, line: line.line, state, settled: accepted.has(id2),
        mine: bits(line.chunks.map((c, i) => ({ text: c.text, off: offMine.has(i) || state === "silent" }))),
        heard: bits(spoken.map((h) => ({ text: quiet.get(h) ?? words[h]!.text.replace(edges, ""), off: offHeard.has(h) }))),
        offer: state === "silent" ? "" : offerOf(line, own!, gaps),
        ...(spoken.length > 0 && { s: Math.min(...spoken.map((h) => words[h]!.s)), e: Math.max(...spoken.map((h) => words[h]!.e)) }),
        ...(only && { only }),
      };
    };
    if (!takes.length) return [row("silent", undefined, [])];

    const everHeard = new Set(takes.flatMap((t) => {
      const off = new Set(t.gaps.flatMap((g) => g.mine));
      return t.pairs.flatMap((p) => (p.mine !== null && !off.has(p.mine) ? [p.mine] : []));
    }));
    const weight = (t: Take) => t.gaps.reduce((n, g) => n + g.mine.length + g.heard.length, 0);
    const best = takes.reduce((a, b) => (weight(b) < weight(a) || (weight(b) === weight(a) && mean(b.pairs.map((p) => words[p.heard ?? -1]?.p ?? 0)) > mean(a.pairs.map((p) => words[p.heard ?? -1]?.p ?? 0))) ? b : a));
    const alike = (g: Gap) => takes.filter((t) => t.gaps.some((x) => lettersOf(x) === lettersOf(g))).length;
    /** Слово, верно услышанное хотя бы в одном повторе, подтверждено: остальные разы программа ослышалась. */
    const left = best.gaps.filter((g) => (g.mine.length ? g.mine.some((i) => !everHeard.has(i)) : alike(g) >= takes.length / 2));
    const sure = (g: Gap) => {
      const own = join(g.mine.map((i) => line.chunks[i]!.letters));
      if (!g.heard.length) return takes.length > 1 || g.mine.length > 1 || own.length >= 4; // короткие слова модель глотает
      if (alike(g) > 1) return true;
      const near = own && editDistance(own, lettersOf(g)) / Math.max(own.length, lettersOf(g).length) <= 0.2;
      return sureOf(g) >= (near ? NEAR_SURE : SURE);
    };
    const out = [row(!left.length ? "same" : left.some(sure) ? "differs" : "unsure", best, left)];
    for (const t of takes) {
      const spoken = t.gaps.flatMap((g) => g.heard);
      const lost = t.gaps.flatMap((g) => g.mine).length;
      if (t !== best && lost > line.chunks.length / 2 && spoken.length >= PHRASE && mean(spoken.map((h) => words[h]!.p)) >= SURE) out.push(row("differs", t, t.gaps, t.repeat));
    }
    return out;
  };

  /** Строка с услышанными словами вместо разошедшихся: знаки и заглавные буквы человека остаются. */
  const offerOf = (line: { chunks: Chunk[] }, own: Take, gaps: Gap[]): string => {
    const out: string[] = [];
    const done = new Set<Gap>();
    const said = (g: Gap) => {
      if (!g.heard.length || done.has(g)) return;
      done.add(g);
      const list = g.heard.map((h) => {
        const text = words[h]!.text.replace(edges, "");
        return h > 0 && /[.!?…]$/.test(words[h - 1]!.text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;
      });
      const [first, last] = [g.mine[0], g.mine[g.mine.length - 1]];
      if (first !== undefined && /^\P{L}*\p{Lu}/u.test(line.chunks[first]!.text)) list[0] = list[0]!.charAt(0).toUpperCase() + list[0]!.slice(1);
      if (last !== undefined) list[list.length - 1] += /[^\p{L}\p{N}]*$/u.exec(line.chunks[last]!.text)![0];
      out.push(...list);
    };
    for (const p of own.pairs) {
      const gap = gaps.find((g) => (p.mine !== null && g.mine.includes(p.mine)) || (p.heard !== null && g.heard.includes(p.heard)));
      if (gap) said(gap);
      else if (p.mine !== null) out.push(line.chunks[p.mine]!.text);
    }
    return tidyLine(out.join(" "));
  };

  const checked = parts.map((p, i): CheckedPart => {
    const own = sings.filter((x) => x.part === i);
    const rows = p.lines.flatMap((_, k) => {
      const list = rowsOf(i, k);
      const seen = new Set<string>();
      for (const x of extras.filter((e) => e.part === i && (e.k === k || (k === 0 && e.k < 0)))) {
        const text = x.run.map((h) => words[h]!.text.replace(edges, "")).join(" ");
        const letters = x.run.map((h) => words[h]!.letters).join(" ");
        const echo = flat.some((l) => similarity(l.text, text) >= 0.7); // та же строка ещё раз: слова не новые
        if (echo || seen.has(letters) || mean(x.run.map((h) => words[h]!.p)) < SURE) continue;
        seen.add(letters);
        const key = `~${letters}`;
        const extra: Row = { key, part: p.part.id, line: x.k < 0 ? -1 : p.lines[k]!.line, state: "extra", settled: accepted.has(key), mine: [], heard: [{ text, off: true }], offer: tidyLine(text), s: words[x.run[0]!]!.s, e: words[x.run[x.run.length - 1]!]!.e };
        if (x.k < 0) list.unshift(extra);
        else list.push(extra);
      }
      return list;
    });
    return { part: p.part.id, name: names.get(p.part.id)!, times: own.map((x) => spanOf(x).s), silent: !own.length, rows };
  });

  const share = known.size / words.length;
  const stranger = words.length >= 8 && share < STRANGER && !accepted.has(ANYWAY);
  const sung = stranger ? null : sungOrder();
  const waits = (x: Row) => !x.settled && (x.state === "differs" || x.state === "silent" || x.state === "extra");
  const open = checked.reduce((n, p) => n + (p.silent ? Number(p.rows.some(waits)) : p.rows.filter(waits).length), 0) + Number(!!sung && !sung.settled);
  const bands = stranger ? [] : sings.map((x, i): Band => ({ occ: `${i}`, kind: parts[x.part]!.part.kind, name: names.get(parts[x.part]!.part.id)!, ...spanOf(x) }));
  return { bands, parts: checked, open, known: share, stranger, sung };

  function spanOf(x: (typeof sings)[number]): { s: number; e: number } {
    const own = [...x.lines.values()].flat().flatMap((q) => (q.heard === null ? [] : [words[q.heard]!]));
    return { s: Math.min(...own.map((w) => w.s)), e: Math.max(...own.map((w) => w.e)) };
  }

  // --- порядок частей ------------------------------------------------------------------------
  function sungOrder(): SungOrder | null {
    const size = (i: number) => parts[i]!.lines.reduce((n, l) => n + l.chunks.length, 0);
    const whole = sings.filter((x) => [...x.lines.keys()].reduce((n, k) => n + parts[x.part]!.lines[k]!.chunks.length, 0) >= size(x.part) * WHOLE);
    if (!r.named && parts.length === 1) return fromSolidText();
    const heard = whole.map((x) => x.part);
    if (!heard.length) return null;
    // Чего не слышно, остаётся на своём месте: пропажу решает человек, а не порядок.
    const after: number[][] = [[], ...heard.map((): number[] => [])];
    const places = pairUp(order, heard);
    let at = 0;
    order.forEach((part, i) => {
      if (places[i]! >= 0) at = places[i]! + 1;
      else if (!heard.includes(part)) after[at]!.push(part);
    });
    const full = [...after[0]!, ...heard.flatMap((part, i) => [part, ...after[i + 1]!])];
    if (full.join() === order.join()) return null;
    const kinds = r.named ? null : classify(full, size);
    return describe(parts.map((p, i) => ({ ...p.part, ...(kinds && { kind: kinds.get(i)! }) })), full, heard);
  }

  /** Текст без пустых строк и пометок: части видны только по тому, как его поют. */
  function fromSolidText(): SungOrder | null {
    const own = parts[0]!;
    const seen = visits.map((v) => v.line).filter((l, i, all) => l !== all[i - 1]);
    const start = (l: number, from: number) => visits.slice(from).find((v) => v.line === l)!.pairs.find((p) => p.heard !== null)!.heard!;
    const pauses = seen.map((l, i) => (i ? Math.max(0, words[start(l, i)]!.s - words[Math.max(0, start(l, i) - 1)]!.e) : 0));
    const segments = findStructure(seen.map((l) => own.lines[l]!.text), pauses);
    const groups = [...new Set(segments.map((s) => s.group))];
    if (segments.length < 2) return null;
    const lines = groups.map((g) => {
      const s = segments.find((x) => x.group === g)!;
      return [...new Set(seen.slice(s.from, s.to))].sort((a, b) => a - b);
    });
    own.lines.forEach((_, l) => {
      if (lines.some((x) => x.includes(l))) return;
      const home = lines.find((x) => x.includes(l - 1)) ?? lines[0]!;
      home.push(l);
      home.sort((a, b) => a - b);
    });
    const made = groups.map((g, i): ReviewPart => ({ id: `${own.part.id}-${i}`, kind: segments.find((s) => s.group === g)!.kind, text: lines[i]!.map((l) => own.lines[l]!.text.trim()).join("\n") }));
    const sequence = segments.map((s) => groups.indexOf(s.group));
    return describe(made, sequence, sequence);
  }

  function describe(own: ReviewPart[], full: number[], heard: number[]): SungOrder {
    const named = namesInOrder(own, full.map((i) => ({ part: own[i]!.id })));
    const list = heard.map((i) => named.get(own[i]!.id)!);
    const key = `порядок~${list.join(",")}`;
    return { key, names: list, settled: accepted.has(key), parts: own, order: full.map((i) => own[i]!.id) };
  }
}

const done = new WeakMap<Review, Check>();
/** То же для черновика, который уже никто не меняет: на каждую букву сверку спрашивают и экран, и счётчик оставшихся мест. */
export function compareOnce(r: Review): Check {
  let c = done.get(r);
  if (!c) done.set(r, (c = compare(r)));
  return c;
}

/** Места элементов a в b при самом длинном общем порядке. -1: пары нет. */
function pairUp(a: number[], b: number[]): number[] {
  const best = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i]![j] = a[i] === b[j] ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!);
  const out = a.map(() => -1);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) out[i++] = j++;
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++;
    else j++;
  }
  return out;
}

/** Соседние слова с одной пометкой собираем вместе. */
function bits(list: Bit[]): Bit[] {
  const out: Bit[] = [];
  for (const b of list) {
    const last = out[out.length - 1];
    if (!b.text) continue;
    if (last && last.off === b.off) last.text += ` ${b.text}`;
    else out.push({ ...b });
  }
  return out;
}

// --- решения человека ----------------------------------------------------------------------------

export function keepMine(r: Review, row: Row): void {
  r.accepted.push(row.key);
}

/** Часть, которую меняет это решение. Если иначе звучит только один повтор, он становится отдельной частью. */
function target(r: Review, row: Row): ReviewPart | undefined {
  const part = r.parts.find((p) => p.id === row.part);
  if (!part || !row.only) return part;
  const places = () => r.order.filter((o) => o.part === part.id);
  if (row.only > places().length) repeatAfter(r, places()[places().length - 1]!.id);
  const place = places()[row.only - 1] ?? places()[places().length - 1]!;
  detachPart(r, place.id);
  return r.parts.find((p) => p.id === place.part);
}

function put(r: Review, row: Row, text: string): ReviewPart | undefined {
  const part = target(r, row);
  if (!part) return undefined;
  const lines = part.text.split("\n");
  if (row.state === "extra") lines.splice(row.line + 1, 0, text);
  else if (text) lines[row.line] = text;
  else lines.splice(row.line, 1);
  part.text = lines.join("\n");
  if (!part.text.trim()) dropPart(r, part.id);
  return part;
}

/** Взять услышанное: строка меняется, лишняя добавляется, а та, которой в записи нет, уходит. */
export function takeHeard(r: Review, row: Row): void {
  put(r, row, row.offer);
}

/** Своя правка: что бы ни было в записи, об этой строке больше не спрашиваем. */
export function rewrite(r: Review, row: Row, text: string): void {
  const part = put(r, row, text.trim());
  if (!part || !text.trim()) return;
  const line = row.state === "extra" ? row.line + 1 : row.line;
  for (const x of compare(r).parts.flatMap((p) => p.rows)) if (x.part === part.id && x.line === line && x.state !== "same" && x.state !== "extra") r.accepted.push(x.key);
}

export function dropPart(r: Review, id: string): void {
  r.order = r.order.filter((o) => o.part !== id);
  r.parts = r.parts.filter((p) => p.id !== id);
}

export function takeOrder(r: Review, sung: SungOrder): void {
  const ids = new Map(sung.parts.map((p) => [p.id, r.parts.some((x) => x.id === p.id) ? p.id : uid()]));
  const kept = r.parts.filter((p) => !p.text.trim());
  r.parts = [...sung.parts.map((p) => ({ ...p, id: ids.get(p.id)! })), ...kept.filter((p) => !ids.has(p.id))];
  r.order = sung.order.map((id) => ({ id: uid(), part: ids.get(id)! }));
  r.named = true;
}

export function keepOrder(r: Review, sung: SungOrder): void {
  r.accepted.push(sung.key);
}

/** Человек уверен, что текст к этой записи: показываем все расхождения. */
export function compareAnyway(r: Review): void {
  r.accepted.push(ANYWAY);
}
