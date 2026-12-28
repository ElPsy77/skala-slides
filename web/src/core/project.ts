/** Презентация как данные: песни, части, слайды и все действия над ними. Функции меняют черновик immer. */

import { namesInOrder } from "./labels";
import { breakLongLine, bestCuts } from "./split";
import type {
  Background, Draft, Occurrence, Part, PartKind, Project, Slide, SlideStyle, Song, SongAudio, SongCheck, Style, TransitionKind, Word,
} from "./types";

let counter = 0;
export function uid(): string {
  counter = (counter + 1) % 1296;
  const random = crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36);
  return `${random}${counter.toString(36).padStart(2, "0")}`;
}

/** Вид из презентации «Скала — Прославление». */
export const ROCK: Style = {
  font: "Arial", size: 76, bold: true, color: "#F5F1E8", align: "center", position: "middle", lineHeight: 1.42,
  uppercase: false, shadow: false, caption: false, background: { kind: "rock", color: "#090908", dim: 0 },
};

/** Стиль «Закат над Скалой» из Skill. Helios нет в свободном доступе, поэтому Montserrat. */
export const SUNSET: Style = {
  font: "Montserrat", size: 72, bold: true, color: "#FFF6EC", align: "center", position: "middle", lineHeight: 1.4,
  uppercase: true, shadow: false, caption: false, background: { kind: "sunset", color: "#1A1412", dim: 0 },
};

export const LIMITS = { size: [24, 200], lineHeight: [1.2, 2], lines: [1, 8], chars: [12, 60], ms: [150, 2000] } as const;

export function newProject(title = "Новая презентация"): Project {
  const now = new Date().toISOString();
  return {
    format: "skala-slides", version: 1, id: "", rev: 0, title, createdAt: now, updatedAt: now,
    style: structuredClone(ROCK), songs: [], logo: { start: true, between: true, end: true },
    linesPerSlide: 4, maxChars: 40, transition: { kind: "none", ms: 400 },
  };
}

type Rules = Pick<Project, "linesPerSlide" | "maxChars">;

/** Строки части по слайдам. Длинная строка займёт на экране две, поэтому и считается за две. */
export function pages(lines: string[], rules: Rules): string[][] {
  if (!lines.length) return [];
  const weight = lines.map((l) => breakLongLine(l, rules.maxChars).length);
  const sum = [0];
  for (const w of weight) sum.push(sum[sum.length - 1]! + w);
  const size = (a: number, b: number) => sum[b]! - sum[a]!;
  const count = Math.ceil(sum[lines.length]! / rules.linesPerSlide);
  const ideal = sum[lines.length]! / count;
  const cuts = bestCuts(lines.length, (a, b) => {
    const s = size(a, b);
    if (s > rules.linesPerSlide && b - a > 1) return Infinity;
    return 100 + (s - ideal) ** 2 + 1e-4 * sum[a]! * s * s;
  });
  return cuts.map((to, i) => lines.slice(cuts[i - 1] ?? 0, to));
}

const slide = (lines: string[]): Slide => ({ id: uid(), lines });

export function songFromDraft(draft: Draft, rules: Rules, extra: Partial<Pick<Song, "audio" | "words" | "title" | "check">> = {}): Song {
  const parts: Part[] = draft.parts.map((d) => ({
    id: uid(), kind: d.kind, ...(d.label && { label: d.label }), slides: pages(d.lines, rules).map(slide),
  }));
  const kept = new Set(parts.filter((p) => p.slides.length).map((p) => p.id));
  return {
    id: uid(),
    title: draft.title ?? "",
    parts: parts.filter((p) => kept.has(p.id)),
    order: draft.order.flatMap((i): Occurrence[] => (parts[i] && kept.has(parts[i].id) ? [{ id: uid(), part: parts[i].id }] : [])),
    ...extra,
  };
}

/** Название песни, а если его не задали — первая строка. */
export function songTitle(song: Song): string {
  return song.title.trim() || song.parts[0]?.slides[0]?.lines[0]?.trim().replace(/[\s,.;:—–-]+$/, "") || "Песня без названия";
}

interface Base {
  key: string;
}
export interface LogoSlide extends Base {
  type: "logo";
  at: "start" | "between" | "end";
}
export interface LyricSlide extends Base {
  type: "lyrics";
  songId: string;
  songIndex: number;
  songTitle: string;
  occId: string;
  partId: string;
  slideId: string;
  kind: PartKind;
  lines: string[];
  style?: Partial<SlideStyle>;
  /** «2 куплет» */
  name: string;
  /** Какой слайд части по счёту и сколько их. */
  piece: [number, number];
  /** Заметка к слайду, как в образце: «2 куплет 1/2». */
  note: string;
  numberInSong: number;
  slidesInSong: number;
  /** Который раз звучит часть и сколько раз всего. */
  repeat: number;
  repeats: number;
}
export type ShowSlide = LogoSlide | LyricSlide;

/** Слайды в порядке показа. */
export function flatten(p: Pick<Project, "songs" | "logo">): ShowSlide[] {
  const out: ShowSlide[] = [];
  const logo = (at: LogoSlide["at"], key: string) => out.push({ type: "logo", at, key });
  if (p.logo.start) logo("start", "logo:start");
  p.songs.forEach((song, songIndex) => {
    if (songIndex > 0 && p.logo.between) logo("between", `logo:${song.id}`);
    const names = namesInOrder(song.parts, song.order);
    const seen = new Map<string, number>();
    const first = out.length;
    for (const occ of song.order) {
      const part = song.parts.find((x) => x.id === occ.part);
      if (!part) continue;
      const repeat = (seen.get(part.id) ?? 0) + 1;
      seen.set(part.id, repeat);
      const n = part.slides.length;
      part.slides.forEach((s, i) => {
        const name = names.get(part.id)!;
        const style = lookOf(song, s);
        out.push({
          type: "lyrics", key: `${occ.id}:${s.id}`, songId: song.id, songIndex, songTitle: songTitle(song), occId: occ.id, partId: part.id, slideId: s.id,
          kind: part.kind, lines: s.lines, ...(style && { style }), name, piece: [i + 1, n], note: n > 1 ? `${name} ${i + 1}/${n}` : name,
          numberInSong: out.length - first + 1, slidesInSong: 0, repeat, repeats: song.order.filter((o) => o.part === part.id).length,
        });
      });
    }
    for (let i = first; i < out.length; i++) (out[i] as LyricSlide).slidesInSong = out.length - first;
  });
  if (p.logo.end && p.songs.length) logo("end", "logo:end");
  return out;
}

/** Вид слайда: свой важнее вида песни, а чего нет ни там ни там, берётся общее. */
const lookOf = (song: Song, s: Slide) => (song.style && s.style ? { ...song.style, ...s.style } : (s.style ?? song.style));

export interface SlideAt {
  song: string;
  part: string;
  slide: string;
}

const getSong = (p: Project, id: string) => p.songs.find((s) => s.id === id);
const getPart = (song: Song | undefined, id: string) => song?.parts.find((x) => x.id === id);

function find(p: Project, at: SlideAt): { song: Song; part: Part; slide: Slide; index: number } | null {
  const song = getSong(p, at.song);
  const part = getPart(song, at.part);
  const index = part?.slides.findIndex((s) => s.id === at.slide) ?? -1;
  return song && part && index >= 0 ? { song, part, slide: part.slides[index]!, index } : null;
}

export function setLines(p: Project, at: SlideAt, lines: string[]): void {
  const f = find(p, at);
  if (f) f.slide.lines = lines.length ? lines : [""];
}

/** Делит слайд перед знаком column строки line. Возвращает номер нового слайда. */
export function splitSlide(p: Project, at: SlideAt, line: number, column: number): string | null {
  const f = find(p, at);
  if (!f) return null;
  const { lines } = f.slide;
  const text = lines[line] ?? "";
  const [head, tail] = [text.slice(0, column).trimEnd(), text.slice(column).trimStart()];
  const before = [...lines.slice(0, line), ...(head ? [head] : [])];
  const after = [...(tail ? [tail] : []), ...lines.slice(line + 1)];
  const next: Slide = { ...slide(after.length ? after : [""]), ...(f.slide.style && { style: { ...f.slide.style } }) };
  f.slide.lines = before.length ? before : [""];
  f.part.slides.splice(f.index + 1, 0, next);
  f.part.manual = true;
  return next.id;
}

/** Присоединяет следующий слайд той же части. Возвращает место стыка для курсора. */
export function mergeWithNext(p: Project, at: SlideAt): { line: number } | null {
  const f = find(p, at);
  const next = f?.part.slides[f.index + 1];
  if (!f || !next) return null;
  const own = f.slide.lines.filter((l) => l.trim());
  f.slide.lines = [...own, ...next.lines.filter((l) => l.trim())];
  if (!f.slide.lines.length) f.slide.lines = [""];
  f.part.slides.splice(f.index + 1, 1);
  f.part.manual = true;
  return { line: own.length };
}

function dropPart(song: Song, part: string): void {
  song.parts = song.parts.filter((x) => x.id !== part);
  song.order = song.order.filter((o) => o.part !== part);
}

export function deleteSlide(p: Project, at: SlideAt): void {
  const f = find(p, at);
  if (!f) return;
  f.part.slides.splice(f.index, 1);
  f.part.manual = true;
  if (!f.part.slides.length) dropPart(f.song, f.part.id);
}

export function addSlideAfter(p: Project, at: SlideAt, lines: string[] = [""]): string {
  const f = find(p, at);
  if (!f) return "";
  const next = slide(lines);
  f.part.slides.splice(f.index + 1, 0, next);
  f.part.manual = true;
  return next.id;
}

export function duplicateSlide(p: Project, at: SlideAt): string {
  const f = find(p, at);
  if (!f) return "";
  const id = addSlideAfter(p, at, [...f.slide.lines]);
  if (f.slide.style) f.part.slides[f.index + 1]!.style = { ...f.slide.style };
  return id;
}

/** Переносит слайд; index считается так, будто слайда на старом месте уже нет. */
export function moveSlide(p: Project, at: SlideAt, to: { part: string; index: number }): void {
  const f = find(p, at);
  const target = getPart(f?.song, to.part);
  if (!f || !target) return;
  f.part.slides.splice(f.index, 1);
  target.slides.splice(Math.max(0, Math.min(to.index, target.slides.length)), 0, f.slide);
  f.part.manual = target.manual = true;
  if (!f.part.slides.length) dropPart(f.song, f.part.id);
}

const place = (song: Song | undefined, occ: string) => song?.order.findIndex((o) => o.id === occ) ?? -1;

export function movePart(p: Project, songId: string, from: number, to: number): void {
  const order = getSong(p, songId)?.order;
  if (order?.[from]) order.splice(to, 0, ...order.splice(from, 1));
}

/** Ещё раз та же часть, сразу после выбранной. */
export function repeatPart(p: Project, songId: string, occ: string, after = occ): string {
  const song = getSong(p, songId);
  const from = place(song, occ);
  if (!song || from < 0) return "";
  const next: Occurrence = { id: uid(), part: song.order[from]!.part };
  song.order.splice(place(song, after) + 1, 0, next);
  return next.id;
}

export function deletePart(p: Project, songId: string, occ: string): void {
  const song = getSong(p, songId);
  const i = place(song, occ);
  if (!song || i < 0) return;
  const { part } = song.order[i]!;
  song.order.splice(i, 1);
  if (!song.order.some((o) => o.part === part)) dropPart(song, part);
}

/** Повтор становится отдельной частью: дальше его правят, не задевая остальные. */
export function detach(p: Project, songId: string, occ: string): string | null {
  const song = getSong(p, songId);
  const i = place(song, occ);
  const part = getPart(song, song?.order[i]?.part ?? "");
  if (!song || !part || song.order.filter((o) => o.part === part.id).length < 2) return null;
  const copy: Part = { ...part, id: uid(), slides: part.slides.map((s) => ({ ...s, id: uid(), lines: [...s.lines] })) };
  song.parts.push(copy);
  song.order[i] = { ...song.order[i]!, part: copy.id };
  return copy.id;
}

export function setKind(p: Project, songId: string, partId: string, kind: PartKind, label?: string): void {
  const part = getPart(getSong(p, songId), partId);
  if (!part) return;
  part.kind = kind;
  if (label?.trim()) part.label = label.trim();
  else delete part.label;
}

/** Новая часть с одним пустым слайдом. after — место, за которым её поставить; без него в конец. */
export function addPart(p: Project, songId: string, after: string | null, kind: PartKind = "verse"): { occ: string; part: string; slide: string } | null {
  const song = getSong(p, songId);
  if (!song) return null;
  const part: Part = { id: uid(), kind, slides: [slide([""])] };
  song.parts.push(part);
  const occ: Occurrence = { id: uid(), part: part.id };
  const i = after ? place(song, after) : song.order.length - 1;
  song.order.splice(i + 1, 0, occ);
  return { occ: occ.id, part: part.id, slide: part.slides[0]!.id };
}

export function moveSong(p: Project, from: number, to: number): void {
  if (p.songs[from]) p.songs.splice(to, 0, ...p.songs.splice(from, 1));
}

/** Ставит песни после выбранной. after === null: в конец. */
export function insertSongs(p: Project, songs: Song[], after: string | null): void {
  const i = p.songs.findIndex((s) => s.id === after);
  p.songs.splice(i < 0 ? p.songs.length : i + 1, 0, ...songs);
}

export function deleteSong(p: Project, id: string): void {
  p.songs = p.songs.filter((s) => s.id !== id);
}

/** Та же песня ещё раз, сразу после первой. Дальше их правят отдельно. */
export function duplicateSong(p: Project, id: string): string {
  const song = getSong(p, id);
  if (!song) return "";
  const ids = new Map(song.parts.map((x) => [x.id, uid()]));
  const copy: Song = {
    ...song, id: uid(),
    parts: song.parts.map((x) => ({ ...x, id: ids.get(x.id)!, slides: x.slides.map((s) => ({ ...s, id: uid(), lines: [...s.lines], ...(s.style && { style: { ...s.style } }) })) })),
    order: song.order.map((o) => ({ id: uid(), part: ids.get(o.part)! })),
    ...(song.style && { style: { ...song.style } }),
    ...(song.check && { check: { ...song.check, settled: [...song.check.settled] } }),
  };
  insertSongs(p, [copy], id);
  return copy.id;
}

export function setSongStyle(p: Project, id: string, change: Partial<SlideStyle> | null): void {
  const song = getSong(p, id);
  if (!song) return;
  if (change === null) delete song.style;
  else song.style = { ...song.style, ...change };
}

export function setSlideStyle(p: Project, at: SlideAt, change: Partial<SlideStyle> | null): void {
  const f = find(p, at);
  if (!f) return;
  if (change === null) delete f.slide.style;
  else f.slide.style = { ...f.slide.style, ...change };
}

/** Новое число строк: собирает слайды заново, кроме частей, разбитых руками. */
export function reflow(p: Project, linesPerSlide: number, maxChars = p.maxChars): void {
  p.linesPerSlide = linesPerSlide;
  p.maxChars = maxChars;
  for (const part of p.songs.flatMap((s) => s.parts)) if (!part.manual) repage(part, p);
}

/** Собирает часть заново по общему правилу, забывая ручное деление. */
export function repage(part: Part, rules: Rules): void {
  const lines = part.slides.flatMap((s) => s.lines).filter((l) => l.trim());
  if (!lines.length) return;
  const old = part.slides;
  let at = 0;
  part.slides = pages(lines, rules).map((group, i) => {
    // Свой вид слайда переходит к тому, где оказалась его первая строка.
    let seen = 0;
    const source = old.find((s) => (seen += s.lines.filter((l) => l.trim()).length) > at);
    at += group.length;
    return { id: old[i]?.id ?? uid(), lines: group, ...(source?.style && { style: source.style }) };
  });
  delete part.manual;
}

// --- чтение сохранённого и чужого --------------------------------------------------

type Loose = Record<string, unknown>;
const obj = (v: unknown): Loose => (v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = "", max = 500) => (typeof v === "string" ? v.slice(0, max) : d);
const num = (v: unknown, d: number, [min, max]: readonly [number, number]) => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
const one = <T extends string>(v: unknown, options: readonly T[], d: T): T => (options.includes(v as T) ? (v as T) : d);
const id = (v: unknown) => (typeof v === "string" && /^[\w-]{1,64}$/.test(v) ? v : uid());
const color = (v: unknown, d: string) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : d);
const KINDS: readonly PartKind[] = ["verse", "prechorus", "chorus", "bridge", "intro", "outro", "other"];

function readBackground(v: unknown, d: Background): Background {
  const x = obj(v);
  const image = typeof x.image === "string" && /^[0-9a-f]{24}$/.test(x.image) ? x.image : undefined;
  const kind = one(x.kind, ["rock", "sunset", "color", "image"], d.kind);
  return { kind: kind === "image" && !image ? "color" : kind, color: color(x.color, d.color), dim: num(x.dim, d.dim, [0, 0.9]), ...(image && { image }) };
}

const STYLE_READERS: { [K in keyof SlideStyle]: (v: unknown, d: SlideStyle[K]) => SlideStyle[K] } = {
  font: (v, d) => (typeof v === "string" && /^[\p{L}\p{N}][\p{L}\p{N} .,&_-]{0,59}$/u.test(v) ? v : d),
  size: (v, d) => num(v, d, LIMITS.size),
  bold: bool,
  color,
  align: (v, d) => one(v, ["left", "center", "right"], d),
  position: (v, d) => one(v, ["top", "middle", "bottom"], d),
  lineHeight: (v, d) => num(v, d, LIMITS.lineHeight),
  uppercase: bool,
  shadow: bool,
  background: readBackground,
};

function readStyle(v: unknown, base: Style): Style {
  const x = obj(v);
  const out = { ...base, caption: bool(x.caption, base.caption) };
  for (const key of Object.keys(STYLE_READERS) as (keyof SlideStyle)[]) {
    (out as Loose)[key] = (STYLE_READERS[key] as (v: unknown, d: unknown) => unknown)(x[key], base[key]);
  }
  return out;
}

/** Свой вид слайда или песни: только то, что в нём названо. */
function readOwnStyle(v: unknown, base: Style): { style?: Partial<SlideStyle> } {
  const own = Object.keys(obj(v)).filter((k) => k in STYLE_READERS) as (keyof SlideStyle)[];
  const style = readStyle(v, base);
  return own.length ? { style: Object.fromEntries(own.map((k) => [k, style[k]])) as Partial<SlideStyle> } : {};
}

function readSlide(v: unknown, base: Style): Slide {
  const x = obj(v);
  const lines = arr(x.lines).filter((l): l is string => typeof l === "string");
  return { id: id(x.id), lines: lines.length ? lines : [""], ...readOwnStyle(x.style, base) };
}

function readCheck(v: unknown): SongCheck | null {
  const x = obj(v);
  if (x.text !== "given" && x.text !== "heard") return null;
  const settled = arr(x.settled).filter((k): k is string => typeof k === "string");
  return { text: x.text, settled, ...(typeof x.open === "number" && { open: Math.round(num(x.open, 0, [0, 1e4])) }) };
}

export function readAudio(v: unknown): SongAudio | null {
  const a = obj(v);
  return /^[0-9a-f]{16,64}$/.test(str(a.id)) ? { id: str(a.id), name: str(a.name, "Запись"), duration: num(a.duration, 0, [0, 1e5]) } : null;
}

export function readWords(v: unknown): Word[] {
  return arr(v).flatMap((w): Word[] => {
    const y = obj(w);
    const ok = typeof y.w === "string" && [y.s, y.e, y.p].every((n) => typeof n === "number" && Number.isFinite(n));
    return ok ? [{ w: str(y.w, "", 100), s: y.s as number, e: y.e as number, p: y.p as number }] : [];
  });
}

function readSong(v: unknown, base: Style): Song | null {
  const x = obj(v);
  const parts = arr(x.parts).flatMap((q): Part[] => {
    const y = obj(q);
    const slides = arr(y.slides).map((s) => readSlide(s, base));
    const label = str(y.label, "", 60).trim();
    return slides.length ? [{ id: id(y.id), kind: one(y.kind, KINDS, "other"), ...(label && { label }), slides, ...(y.manual === true && { manual: true }) }] : [];
  });
  if (!parts.length) return null;
  const known = new Set(parts.map((q) => q.id));
  let order = arr(x.order).flatMap((o): Occurrence[] => (known.has(str(obj(o).part)) ? [{ id: id(obj(o).id), part: str(obj(o).part) }] : []));
  const used = new Set(order.map((o) => o.part));
  // Потерянный порядок восстанавливаем так, чтобы ни одна часть не пропала.
  order = [...order, ...parts.filter((q) => !used.has(q.id)).map((q) => ({ id: uid(), part: q.id }))];
  const audio = readAudio(x.audio);
  const words = readWords(x.words);
  const check = readCheck(x.check);
  return { id: id(x.id), title: str(x.title), parts, order, ...(audio && { audio }), ...(words.length > 0 && { words }), ...(check && { check }), ...readOwnStyle(x.style, base) };
}

/** Проект из файла или хранилища. Чего нет — дополняется, что испорчено — заменяется обычным. */
export function readProject(data: unknown): Project {
  const x = obj(data);
  const d = newProject();
  const logo = obj(x.logo);
  const transition = obj(x.transition);
  const kind = obj(obj(x.style).background).kind === "sunset" ? SUNSET : ROCK;
  const style = readStyle(x.style, structuredClone(kind));
  return {
    format: "skala-slides", version: 1, id: str(x.id, "", 64), rev: num(x.rev, 0, [0, 1e9]),
    title: str(x.title).trim() || d.title, createdAt: str(x.createdAt, d.createdAt, 40), updatedAt: str(x.updatedAt, d.updatedAt, 40),
    style,
    songs: arr(x.songs).flatMap((s) => readSong(s, style) ?? []),
    logo: { start: bool(logo.start, true), between: bool(logo.between, true), end: bool(logo.end, true) },
    linesPerSlide: Math.round(num(x.linesPerSlide, d.linesPerSlide, LIMITS.lines)),
    maxChars: Math.round(num(x.maxChars, d.maxChars, LIMITS.chars)),
    transition: { kind: one<TransitionKind>(transition.kind, ["none", "fade", "black"], "none"), ms: num(transition.ms, 400, LIMITS.ms) },
  };
}
