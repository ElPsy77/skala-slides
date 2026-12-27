/** Слайд как набор фигур. Из одной и той же сцены рисуются экран, миниатюры и PPTX. */

import { flatten, type LyricSlide, type ShowSlide } from "./project";
import { breakLongLine } from "./split";
import { hasKazakh } from "./text";
import type { Align, Background, Project, Style } from "./types";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
interface Stop {
  at: number;
  color: string;
  opacity?: number;
}
export interface TextShape extends Box {
  t: "text";
  role: "lyrics" | "caption";
  lines: string[];
  font: string;
  size: number;
  bold: boolean;
  color: string;
  align: Align;
  anchor: "top" | "middle" | "bottom";
  lineHeight: number;
  tracking?: number;
  shadow?: boolean;
  opacity?: number;
}
export type Shape =
  | ({ t: "rect" | "ellipse"; fill: string; opacity?: number; name?: string } & Box)
  | ({ t: "gradient" | "glow"; stops: Stop[]; name?: string } & Box)
  | { t: "poly"; points: [number, number][]; fill: string; opacity?: number; name?: string }
  | ({ t: "image"; src: string; fit?: "cover"; opacity?: number } & Box)
  | ({ t: "logo"; name: string } & Box)
  | TextShape;

export interface Fit {
  /** Строка не поместилась и перенесена. */
  wrapped: boolean;
  /** Шрифт уменьшен, чтобы текст не вышел за край. */
  shrunk: boolean;
  size: number;
  lines: number;
}
export interface Scene {
  width: number;
  height: number;
  back: Shape[];
  front: Shape[];
  fit: Fit;
}
export interface View {
  width: number;
  height: number;
}
/** Ширина строки в пикселях. */
export type Measure = (text: string, font: string, size: number, bold: boolean, tracking?: number) => number;

export const FULL_HD: View = { width: 1920, height: 1080 };

/** Доля размера шрифта ниже базовой линии: по ней PowerPoint считает высоту блока. */
const DESCENTS = new Map<string, number>([
  ["Arial", 0.212], ["Montserrat", 0.251], ["PT Serif", 0.286], ["Oswald", 0.289], ["Roboto Condensed", 0.244], ["Golos Text", 0.22],
]);
export const descentOf = (font: string) => DESCENTS.get(font) ?? 0.24;
export const knowsDescent = (font: string) => DESCENTS.has(font);
export const learnDescent = (font: string, value: number) => void DESCENTS.set(font, value);

/** PowerPoint хранит интервал целыми пунктами, поэтому и на экране берём кратный им. */
const wholePoints = (px: number) => Math.round(px * 0.75) / 0.75;

const blockHeight = (n: number, size: number, lineHeight: number, descent: number) => 0.75 * lineHeight + (n - 1) * lineHeight + descent * size;

/** Высоты базовых линий. Формула снята с настоящего PowerPoint: первая линия на ¾ интервала ниже верха блока. */
export function baselines(t: Pick<TextShape, "y" | "h" | "size" | "lineHeight" | "anchor" | "lines">, descent: number): number[] {
  const height = blockHeight(t.lines.length, t.size, t.lineHeight, descent);
  const top = t.anchor === "top" ? t.y : t.anchor === "bottom" ? t.y + t.h - height : t.y + t.h / 2 - height / 2;
  return t.lines.map((_, i) => top + 0.75 * t.lineHeight + i * t.lineHeight);
}

// --- фон ---------------------------------------------------------------------------

// Контуры гор из файла Skill (EMU, 6350 на пиксель).
const E = 6350;
type Outline = [number, number][];
const FAR: Outline = [[0, 5753100], [1123950, 5219700], [2085975, 5600700], [3810000, 4695825], [5181600, 5334000], [6572250, 4924425], [7848600, 5543550], [9544050, 4857750], [10848975, 5391150], [12192000, 5048250]];
const MIDDLE: Outline = [[0, 6115050], [1428750, 5648325], [3095625, 6048375], [4448175, 5400675], [6029325, 6010275], [7439025, 5667375], [9344025, 6181725], [10572750, 5734050], [12192000, 6048375]];
const NEAR: Outline = [[0, 6572250], [1381125, 6191250], [3143250, 6648450], [5257800, 6038850], [7134225, 6619875], [9220200, 6153150], [10858500, 6524625], [12192000, 6324600]];

/** Горы стоят на нижнем крае кадра. На узком экране берём их часть покрупнее, а не сжимаем. */
function hills(outline: Outline, view: View, fill: string, name: string, down = 0): Shape {
  const tall = view.width < view.height;
  const k = tall ? 1.7 : view.width / 1920;
  const shift = tall ? view.width * 0.3 - 600 * k : 0;
  const round = (n: number) => Math.round(n * 10) / 10;
  const points = outline.map(([x, y]): [number, number] => [round((x / E) * k + shift), round(view.height - (1080 - (y + down) / E) * k)]);
  const visible = points.filter(([x], i) => (points[i + 1]?.[0] ?? x) >= 0 && (points[i - 1]?.[0] ?? x) <= view.width);
  const [first, last] = [visible[0]!, visible[visible.length - 1]!];
  return { t: "poly", name, fill, points: [...visible, [last[0], view.height], [first[0], view.height]] };
}

const full = (v: View): Box => ({ x: 0, y: 0, w: v.width, h: v.height });

function sky(v: View): Shape[] {
  return [
    { t: "rect", ...full(v), fill: "#1A1412" },
    { t: "gradient", ...full(v), name: "Небо", stops: [{ at: 0, color: "#1A1412" }, { at: 0.55, color: "#1E1613" }, { at: 1, color: "#33211A" }] },
  ];
}

function sunset(v: View): Shape[] {
  const tall = v.width < v.height;
  const d = tall ? 420 : 282;
  const cx = tall ? v.width * 0.7 : v.width * 0.8296;
  const cy = tall ? v.height * 0.72 : v.height * 0.6389;
  const glow = d * 1.9;
  return [
    ...sky(v),
    { t: "glow", name: "Ореол", x: cx - glow / 2, y: cy - glow / 2, w: glow, h: glow, stops: [{ at: 0, color: "#FF8A3D", opacity: 0.35 }, { at: 0.55, color: "#FF8A3D", opacity: 0.16 }, { at: 1, color: "#FF8A3D", opacity: 0 }] },
    { t: "ellipse", name: "Солнце", x: cx - d / 2, y: cy - d / 2, w: d, h: d, fill: "#FF8A3D" },
    hills(FAR, v, "#492C1C", "Дальние горы"),
    hills(MIDDLE, v, "#34221A", "Средние горы"),
    hills(NEAR, v, "#241A16", "Ближние горы"),
  ];
}

const quietHills = (v: View): Shape[] => [
  ...sky(v),
  hills(FAR, v, "#35241C", "Дальние горы", 533400),
  hills(MIDDLE, v, "#2B1D17", "Средние горы", 533400),
  hills(NEAR, v, "#211916", "Ближние горы"),
];

function backdrop(b: Background, v: View): Shape[] {
  const base: Shape = { t: "rect", ...full(v), fill: b.color };
  if (b.kind === "rock") return [base, { t: "image", src: "builtin:rock", ...full(v), fit: "cover" }];
  if (b.kind === "sunset") return quietHills(v);
  if (b.kind === "image" && b.image) {
    const veil: Shape[] = b.dim > 0 ? [{ t: "rect", ...full(v), fill: "#000000", opacity: b.dim, name: "Затемнение" }] : [];
    return [base, { t: "image", src: `asset:${b.image}`, ...full(v), fit: "cover" }, ...veil];
  }
  return [base];
}

/** Яркость цвета от 0 до 1 (WCAG). */
export function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const LOGO_RATIO = 1376 / 388;

function logoScene(p: Project, v: View): Shape[] {
  const b = p.style.background;
  const tall = v.width < v.height;
  const light = (b.kind === "color" || b.kind === "image") && luminance(b.color) * (b.kind === "image" ? 1 - b.dim : 1) > 0.4;
  const name = light ? "wordmark-caption-dark" : "wordmark-caption-milk";
  if (b.kind === "sunset") {
    const w = tall ? v.width * 0.72 : 780;
    const h = w / LOGO_RATIO;
    return [...sunset(v), { t: "logo", name, x: tall ? (v.width - w) / 2 : v.width * 0.09375, y: (tall ? v.height * 0.36 : v.height * 0.4537) - h / 2, w, h }];
  }
  const w = tall ? v.width * 0.62 : 513;
  const h = w / LOGO_RATIO;
  return [...backdrop(b, v), { t: "logo", name, x: (v.width - w) / 2, y: v.height / 2 - h / 2 + (tall ? 0 : 7), w, h }];
}

// --- текст ---------------------------------------------------------------------------

/** Мельче из зала уже не прочесть: дальше слова делим по буквам, а мельчаем, только чтобы уместить строки по высоте. */
const SMALLEST = 24;
const TINIEST = 4;

/** Самое длинное начало (от 1 до max), которое ещё помещается. */
function longest(max: number, fits: (n: number) => boolean): number {
  let [ok, bad] = [1, max + 1];
  while (bad - ok > 1) {
    const middle = (ok + bad) >> 1;
    if (fits(middle)) ok = middle;
    else bad = middle;
  }
  return ok;
}

/** Слова, которые не помещаются даже в одиночку, делит по буквам: лучше так, чем за краем кадра. */
function chop(line: string, fits: (s: string) => boolean): string {
  return line.split(" ").map((word) => {
    const out: string[] = [];
    for (let rest = [...word]; rest.length; ) {
      const n = longest(rest.length, (k) => fits(rest.slice(0, k).join("")));
      out.push(rest.slice(0, n).join(""));
      rest = rest.slice(n);
    }
    return out.join(" ");
  }).join(" ");
}

function wrap(line: string, maxChars: number, fits: (s: string) => boolean): string[] {
  if (line.length <= maxChars && fits(line)) return [line];
  for (let m = Math.min(line.length - 1, maxChars); m >= 4; m--) {
    const pieces = breakLongLine(line, m);
    if (pieces.every(fits)) return pieces;
  }
  return breakLongLine(line, 4);
}

/** Где можно ставить текст: у обычного фона почти весь кадр, у гор — над ними. */
function textArea(b: Background, v: View): { box: Box; room: Box } {
  const tall = v.width < v.height;
  const side = tall ? v.width * 0.06 : 80;
  const w = v.width - side * 2;
  if (b.kind === "sunset") {
    const top = tall ? v.height * 0.1 : 110;
    const bottom = tall ? v.height * 0.72 : v.height - 270;
    const box = { x: side, y: top, w, h: bottom - top };
    return { box, room: box };
  }
  // Центр текста в образце чуть выше середины кадра: 520 из 1080.
  const middle = v.height / 2 - (tall ? 0 : 20);
  const half = tall ? v.height * 0.34 : 350 + (v.height - 1080) / 2;
  const most = middle - v.height * 0.06;
  return { box: { x: side, y: middle - half, w, h: half * 2 }, room: { x: side, y: middle - most, w, h: most * 2 } };
}

function lyricScene(s: LyricSlide, p: Project, v: View, measure: Measure): Scene {
  const style: Style = { ...p.style, ...s.style };
  const tall = v.width < v.height;
  const { box, room } = textArea(style.background, v);
  const safe = tall ? box.w : v.width * 0.88;
  const source = s.lines.map((l) => l.trim()).filter(Boolean).map((l) => (style.uppercase ? l.toLocaleUpperCase("ru") : l));
  const descent = descentOf(style.font);
  const width = (text: string, size: number) => measure(text, style.font, size, style.bold);

  let size = style.size;
  let lines: string[];
  let lineHeight: number;
  for (;;) {
    const fits = (t: string) => width(t, size) <= safe;
    const own = size > SMALLEST ? source : source.map((l) => chop(l, fits));
    lines = own.flatMap((l) => wrap(l, tall ? Infinity : p.maxChars, fits));
    lineHeight = wholePoints(size * style.lineHeight);
    const tooWide = lines.some((l) => width(l, size) > box.w);
    if (size <= TINIEST || (!tooWide && blockHeight(lines.length, size, lineHeight, descent) <= room.h)) break;
    size = size > SMALLEST ? Math.max(SMALLEST, Math.min(size - 1, Math.floor(size * 0.96))) : size - 1;
  }
  const height = blockHeight(lines.length, size, lineHeight, descent);
  const area = height > box.h ? room : box;
  const front: Shape[] = [];
  if (lines.length) {
    front.push({
      t: "text", role: "lyrics", ...area, lines, font: style.font, size, bold: style.bold, color: style.color, align: style.align, anchor: style.position, lineHeight,
      ...(style.shadow && { shadow: true }),
    });
  }
  if (style.caption) {
    const warm = style.background.kind === "sunset";
    if (warm && lines.length) {
      const last = baselines({ ...area, size, lineHeight, anchor: style.position, lines }, descent)[lines.length - 1]!;
      const x = style.align === "left" ? area.x : style.align === "right" ? area.x + area.w - 90 : v.width / 2 - 45;
      front.unshift({ t: "rect", name: "Акцент", x, y: Math.round(last + descent * size + 26), w: 90, h: 6, fill: "#FF8A3D" });
    }
    const font = warm ? "Roboto Condensed" : style.font;
    const w = v.width * 0.86;
    const title = s.songTitle.toLocaleUpperCase("ru");
    const label = (n: number) => `${n < title.length ? `${title.slice(0, n).trimEnd()}…` : title} · ${s.numberInSong} / ${s.slidesInSong}`;
    front.push({
      t: "text", role: "caption", x: v.width * 0.07, y: v.height - (tall ? 190 : 120), w, h: 44,
      lines: [label(longest(title.length, (n) => measure(label(n), font, 28, false, 3) <= w))],
      font, size: 28, bold: false, color: warm ? "#F2C79B" : style.color, align: "center", anchor: "middle", lineHeight: 40, tracking: 3,
      ...(!warm && { opacity: 0.6 }),
    });
  }
  return {
    width: v.width, height: v.height, back: backdrop(style.background, v), front,
    fit: { wrapped: lines.length > source.length, shrunk: size < style.size, size, lines: lines.length },
  };
}

export function buildScene(s: ShowSlide, p: Project, view: View, measure: Measure): Scene {
  if (s.type === "lyrics") return lyricScene(s, p, view, measure);
  return { width: view.width, height: view.height, back: logoScene(p, view), front: [], fit: { wrapped: false, shrunk: false, size: p.style.size, lines: 0 } };
}

/** Всё, что нужно серверу для файла PPTX. */
export function buildDeck(p: Project, measure: Measure) {
  const show = flatten(p);
  let song = "";
  const slides = show.map((s, i) => {
    const { back, front } = buildScene(s, p, FULL_HD, measure);
    // Заставка перед песней открывает её раздел, последняя остаётся в разделе последней песни.
    const own = s.type === "lyrics" ? s : show.slice(i).find((x) => x.type === "lyrics");
    const starts = !!own && own.songId !== song; // сверяем песню, а не название: оно у двух песен бывает одно
    if (own) song = own.songId;
    return { back, front, notes: s.type === "lyrics" ? s.note : "", ...(starts && { section: own.songTitle }) };
  });
  const text = p.songs.flatMap((x) => x.parts.flatMap((q) => q.slides.flatMap((s) => s.lines))).join(" ");
  const language = hasKazakh(text) ? "kk-KZ" : "ru-RU";
  return { title: p.title, width: FULL_HD.width, height: FULL_HD.height, language, transition: p.transition, slides, project: p };
}
