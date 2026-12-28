/** Проверка текста до слайдов: части обычным текстом, время каждой строки, сомнительные слова. */

import { namesInOrder } from "./labels";
import { insertSongs, repage, songFromDraft, uid } from "./project";
import { alignWords, type TimedLine } from "./song";
import { normalize } from "./text";
import type { Draft, Part, PartKind, Project, Song, SongAudio, SongCheck, Word } from "./types";

export interface ReviewPart {
  id: string;
  kind: PartKind;
  label?: string;
  text: string;
}
export interface Review {
  title: string;
  parts: ReviewPart[];
  order: { id: string; part: string }[];
  audio?: SongAudio;
  words?: Word[];
  /** Слова и места, которые человек уже счёл верными. */
  accepted: string[];
  /** Текст дал человек, а запись нужна только для сверки: см. check.ts. Нет: слова услышала программа. */
  given?: boolean;
  /** Части в тексте были подписаны: их виды придумал человек, менять их программа не должна. */
  named?: boolean;
  /** Сверяем песню, которая уже есть в презентации. */
  song?: string;
}

type Extra = Partial<Pick<Review, "title" | "audio" | "words" | "given">>;

export function reviewFromDraft(draft: Draft, extra: Extra = {}): Review {
  const parts = draft.parts.map((p): ReviewPart => ({ id: uid(), kind: p.kind, ...(p.label && { label: p.label }), text: p.lines.join("\n") }));
  return { title: draft.title ?? "", ...(draft.named && { named: true }), ...extra, parts, order: draft.order.map((i) => ({ id: uid(), part: parts[i]!.id })), accepted: [] };
}

const linesOf = (part: Part) => part.slides.flatMap((s) => s.lines).filter((l) => l.trim());

export function reviewFromSong(song: Song): Review {
  return {
    title: song.title, song: song.id, accepted: [...(song.check?.settled ?? [])], named: true, order: song.order.map((o) => ({ ...o })),
    ...(song.check?.text === "given" && { given: true }),
    ...(song.audio && { audio: song.audio }), ...(song.words && { words: song.words }),
    parts: song.parts.map((p) => ({ id: p.id, kind: p.kind, ...(p.label && { label: p.label }), text: linesOf(p).join("\n") })),
  };
}

const lines = (text: string) => text.split("\n").map((l) => l.trim()).filter(Boolean);

export function reviewToDraft(r: Review): Draft {
  return {
    ...(r.title.trim() && { title: r.title.trim() }),
    parts: r.parts.map((p) => ({ kind: p.kind, ...(p.label && { label: p.label }), lines: lines(p.text) })),
    order: r.order.map((o) => r.parts.findIndex((p) => p.id === o.part)).filter((i) => i >= 0),
  };
}

export interface TimedPart {
  occ: string;
  part: string;
  name: string;
  kind: PartKind;
  /** Первое ли это место части в песне: правят текст именно там. */
  first: boolean;
  lines: TimedLine[];
  s?: number;
  e?: number;
}

/** Когда звучит каждая часть и строка. Пустые строки текста сохраняют своё место. */
export function timeline(r: Pick<Review, "parts" | "order" | "words">): TimedPart[] {
  const names = namesInOrder(r.parts, r.order);
  const index = new Map(r.parts.map((p, i) => [p.id, i]));
  const rows = r.order.flatMap((o) => (index.has(o.part) ? [{ occ: o.id, i: index.get(o.part)! }] : []));
  const text = rows.map(({ i }) => r.parts[i]!.text.split("\n"));
  const timed = alignWords(text.flat(), r.words ?? []);
  const seen = new Set<number>();
  let at = 0;
  return rows.map(({ occ, i }, k) => {
    const own = timed.slice(at, (at += text[k]!.length));
    const known = own.filter((l) => l.s !== undefined);
    const first = !seen.has(i);
    seen.add(i);
    return {
      occ, part: r.parts[i]!.id, name: names.get(r.parts[i]!.id)!, kind: r.parts[i]!.kind, first, lines: own,
      ...(known.length > 0 && { s: known[0]!.s, e: known[known.length - 1]!.e }),
    };
  });
}

export interface Doubt {
  key: string;
  part: string;
  occ: string;
  line: number;
  text: string;
  /** Место слова в тексте части. */
  from: number;
  to: number;
  s: number;
  e: number;
}

const SURE = 0.6;

export function doubts(r: Review, time: TimedPart[]): Doubt[] {
  const accepted = new Set(r.accepted);
  const out: Doubt[] = [];
  for (const t of time) {
    if (!t.first) continue;
    const repeats = time.filter((x) => x.part === t.part && x !== t);
    const text = r.parts.find((p) => p.id === t.part)!.text;
    let offset = 0;
    text.split("\n").forEach((line, i) => {
      let at = 0;
      t.lines[i]?.tokens.forEach((token, k) => {
        const from = line.indexOf(token.text, at);
        at = from + token.text.length;
        if (token.p === undefined || token.p >= SURE || token.s === undefined) return;
        // Услышано так же и в другом повторе — значит, не случайность.
        if (repeats.some((x) => x.lines[i]?.tokens[k]?.p !== undefined)) return;
        const key = `${normalize(token.text)}@${token.s.toFixed(2)}`;
        if (!accepted.has(key)) out.push({ key, part: t.part, occ: t.occ, line: i, text: token.text, from: offset + from, to: offset + at, s: token.s, e: token.e! });
      });
      offset += line.length + 1;
    });
  }
  return out.sort((a, b) => a.s - b.s);
}

const placeOf = (r: Review, occ: string) => r.order.findIndex((o) => o.id === occ);

/** Делит часть перед строкой line. Вторая половина встаёт следом везде, где часть звучит. */
export function splitPart(r: Review, occ: string, line: number): void {
  const part = r.parts.find((p) => p.id === r.order[placeOf(r, occ)]?.part);
  if (!part) return;
  const all = part.text.split("\n");
  const [a, b] = [all.slice(0, line).join("\n").trim(), all.slice(line).join("\n").trim()];
  if (!a || !b) return;
  part.text = a;
  const next: ReviewPart = { id: uid(), kind: part.kind, ...(part.label && { label: part.label }), text: b };
  r.parts.push(next);
  r.order = r.order.flatMap((o) => (o.part === part.id ? [o, { id: uid(), part: next.id }] : [o]));
}

/** Где пустые строки делят текст. Единственная пустая строка под курсором не в счёт: её ещё допишут. */
export function breaks(text: string, caret: number): { from: number; to: number }[] {
  const all = text.split("\n");
  const line = text.slice(0, caret).split("\n").length - 1;
  const out: { from: number; to: number }[] = [];
  let from = -1;
  all.forEach((l, i) => {
    if (!l.trim()) return;
    if (from >= 0 && i - from > 1 && !(i - from === 2 && line === from + 1)) out.push({ from: from + 1, to: i });
    from = i;
  });
  return out;
}

/** Новый текст части. Пустая строка внутри делит её, как в сборнике песен.
 *  Возвращает новое место курсора, если часть разделилась. */
export function retype(r: Review, id: string, text: string, caret: number): { part: string; at: number } | null {
  const part = r.parts.find((p) => p.id === id);
  if (!part) return null;
  const cuts = breaks(text, caret);
  part.text = text;
  if (!cuts.length) return null;
  const all = text.split("\n");
  const offset = (line: number) => all.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  const pieces = [0, ...cuts.map((c) => c.to)].map((first, i) => ({ id: i ? uid() : id, start: offset(first), text: all.slice(first, cuts[i]?.from).join("\n") }));
  part.text = pieces[0]!.text;
  const { text: _, id: __, ...head } = part;
  r.parts.push(...pieces.slice(1).map((p) => ({ ...head, id: p.id, text: p.text })));
  r.order = r.order.flatMap((o) => (o.part === id ? [o, ...pieces.slice(1).map((p) => ({ id: uid(), part: p.id }))] : [o]));
  const own = pieces.find((p) => caret <= p.start + p.text.length) ?? pieces[pieces.length - 1]!;
  return { part: own.id, at: Math.max(0, Math.min(own.text.length, caret - own.start)) };
}

const uses = (r: Review, part: string) => r.order.filter((o) => o.part === part).length;

function dropUnused(r: Review): void {
  r.parts = r.parts.filter((p) => uses(r, p.id) > 0);
}

/** Приклеивает часть к предыдущей. Повторы, в которых такой пары нет, не меняются. */
export function joinWithPrevious(r: Review, occ: string): void {
  const i = placeOf(r, occ);
  const [before, own] = [r.order[i - 1], r.order[i]];
  const a = r.parts.find((p) => p.id === before?.part);
  const b = r.parts.find((p) => p.id === own?.part);
  if (!before || !own || !a || !b || a === b) return;
  const together = r.order.every((o, k) => o.part !== a.id || r.order[k + 1]?.part === b.id) && uses(r, a.id) === uses(r, b.id);
  const text = `${a.text.trimEnd()}\n${b.text.trimStart()}`;
  if (together) {
    a.text = text;
    r.order = r.order.filter((o) => o.part !== b.id);
  } else {
    const joined: ReviewPart = { ...a, id: uid(), text };
    r.parts.push(joined);
    before.part = joined.id;
    r.order.splice(i, 1);
  }
  dropUnused(r);
}

export function removePart(r: Review, occ: string): void {
  r.order = r.order.filter((o) => o.id !== occ);
  dropUnused(r);
}

export function detachPart(r: Review, occ: string): void {
  const o = r.order[placeOf(r, occ)];
  const part = r.parts.find((p) => p.id === o?.part);
  if (!o || !part || uses(r, part.id) < 2) return;
  const copy = { ...part, id: uid() };
  r.parts.push(copy);
  o.part = copy.id;
}

export function repeatAfter(r: Review, occ: string): void {
  const i = placeOf(r, occ);
  if (i >= 0) r.order.splice(i + 1, 0, { id: uid(), part: r.order[i]!.part });
}

export function addAfter(r: Review, occ: string | null): string {
  const part: ReviewPart = { id: uid(), kind: "verse", text: "" };
  r.parts.push(part);
  r.order.splice(occ ? placeOf(r, occ) + 1 : r.order.length, 0, { id: uid(), part: part.id });
  return part.id;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wanted = (find: string) => new RegExp(escape(find.trim()), "giu");

export function count(r: Review, find: string): number {
  return find.trim() ? r.parts.reduce((n, p) => n + (p.text.match(wanted(find))?.length ?? 0), 0) : 0;
}

export function replaceAll(r: Review, find: string, to: string): void {
  if (find.trim()) for (const p of r.parts) p.text = p.text.replace(wanted(find), () => to);
}

/** Кладёт проверенный текст в презентацию. Возвращает номер песни.
 *  after: после какой песни поставить новую; нет её: в конец. open: сколько мест осталось проверить. */
export function applyReview(p: Project, r: Review, { after = null, open }: { after?: string | null; open?: number } = {}): string {
  const old = p.songs.find((s) => s.id === r.song);
  if (old) {
    Object.assign(old, reviewed(old, r, p, open));
    return old.id;
  }
  const song = songFromDraft(reviewToDraft(r), p, sourceOf(r, open));
  insertSongs(p, [song], after);
  return song.id;
}

/** Откуда текст песни и что с ним решили. */
function sourceOf(r: Review, open?: number): Pick<Song, "audio" | "words" | "check"> {
  const check: SongCheck = { text: r.given ? "given" : "heard", settled: [...r.accepted], ...(r.words && open !== undefined && { open }) };
  return { ...(r.audio && { audio: r.audio }), ...(r.words && { words: r.words }), check };
}

/** Та же песня после проверки. Часть, в которой текст не поменяли, остаётся со своими слайдами. */
export function reviewed(old: Song, r: Review, rules: Project, open?: number): Song {
  const kept = r.parts.filter((x) => lines(x.text).length);
  const known = new Set(kept.map((x) => x.id));
  const parts = kept.map((x): Part => {
    const was = old.parts.find((q) => q.id === x.id);
    const text = lines(x.text);
    const head = { id: x.id, kind: x.kind, ...(x.label && { label: x.label }) };
    if (was && linesOf(was).join("\n") === text.join("\n")) {
      const { slides, manual } = was;
      return { ...head, slides, ...(manual && { manual }) };
    }
    return retext({ ...head, slides: was ? was.slides : [] }, text, rules, was?.manual);
  });
  return { ...old, title: r.title.trim(), parts, order: r.order.filter((o) => known.has(o.part)), ...sourceOf(r, open) };
}

/** Новый текст в старые слайды: если число строк не изменилось, деление остаётся прежним. */
function retext(part: Part, text: string[], rules: Project, manual?: boolean): Part {
  const sizes = part.slides.map((s) => s.lines.filter((l) => l.trim()).length);
  if (part.slides.length && sizes.reduce((a, b) => a + b, 0) === text.length) {
    let at = 0;
    return { ...part, slides: part.slides.map((s, i) => ({ ...s, lines: text.slice(at, (at += sizes[i]!)) })), ...(manual && { manual }) };
  }
  const fresh: Part = { ...part, slides: [{ id: part.slides[0]?.id ?? uid(), lines: text, ...(part.slides[0]?.style && { style: part.slides[0].style }) }] };
  repage(fresh, rules);
  return fresh;
}

/** Черновик проверки из браузера: незаконченную песню можно продолжить. */
export function readReview(data: unknown): Review | null {
  const x = data as Partial<Review> | null;
  if (!x || !Array.isArray(x.parts) || !Array.isArray(x.order) || !x.parts.every((p) => p && typeof p.id === "string" && typeof p.text === "string")) return null;
  return { ...x, title: String(x.title ?? ""), parts: x.parts, order: x.order, accepted: Array.isArray(x.accepted) ? x.accepted : [] };
}

