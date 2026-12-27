/** Чтение презентаций из версии 1.2.1, дословно. На неё можно вернуться из «Истории версий», поэтому то, что пишет новая
 *  программа, должно открываться и по этим правилам, со всем текстом. Этот файл не меняют: он и есть старая программа. */
import type { Background, Occurrence, Part, PartKind, Project, Slide, SlideStyle, Song, SongAudio, Style, TransitionKind, Word } from "../types";

let counter = 0;
const uid = () => `old${counter++}`;

const ROCK: Style = {
  font: "Arial", size: 76, bold: true, color: "#F5F1E8", align: "center", position: "middle", lineHeight: 1.42,
  uppercase: false, shadow: false, caption: false, background: { kind: "rock", color: "#090908", dim: 0 },
};

const SUNSET: Style = {
  font: "Montserrat", size: 72, bold: true, color: "#FFF6EC", align: "center", position: "middle", lineHeight: 1.4,
  uppercase: true, shadow: false, caption: false, background: { kind: "sunset", color: "#1A1412", dim: 0 },
};

const LIMITS = { size: [24, 200], lineHeight: [1.2, 2], lines: [1, 8], chars: [12, 60], ms: [150, 2000] } as const;

function newProject(title = "Новая презентация"): Project {
  const now = new Date().toISOString();
  return {
    format: "skala-slides", version: 1, id: "", rev: 0, title, createdAt: now, updatedAt: now,
    style: structuredClone(ROCK), songs: [], logo: { start: true, between: true, end: true },
    linesPerSlide: 4, maxChars: 40, transition: { kind: "none", ms: 400 },
  };
}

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

function readSlide(v: unknown, base: Style): Slide {
  const x = obj(v);
  const lines = arr(x.lines).filter((l): l is string => typeof l === "string");
  const own = Object.keys(obj(x.style)).filter((k) => k in STYLE_READERS) as (keyof SlideStyle)[];
  const style = readStyle(x.style, base);
  return { id: id(x.id), lines: lines.length ? lines : [""], ...(own.length > 0 && { style: Object.fromEntries(own.map((k) => [k, style[k]])) as Partial<SlideStyle> }) };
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
  const a = obj(x.audio);
  const audio: SongAudio | null = /^[0-9a-f]{16,64}$/.test(str(a.id)) ? { id: str(a.id), name: str(a.name, "Запись"), duration: num(a.duration, 0, [0, 1e5]) } : null;
  const words = arr(x.words).flatMap((w): Word[] => {
    const y = obj(w);
    const ok = typeof y.w === "string" && [y.s, y.e, y.p].every((n) => typeof n === "number" && Number.isFinite(n));
    return ok ? [{ w: str(y.w, "", 100), s: y.s as number, e: y.e as number, p: y.p as number }] : [];
  });
  return { id: id(x.id), title: str(x.title), parts, order, ...(audio && { audio }), ...(words.length > 0 && { words }) };
}

/** Проект из файла или хранилища. Чего нет — дополняется, что испорчено — заменяется обычным. */
export function readProject121(data: unknown): Project {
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
