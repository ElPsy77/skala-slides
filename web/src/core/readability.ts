/** Прочтут ли слайд с последнего ряда. */

import type { ShowSlide } from "./project";
import { luminance, type Scene } from "./scene";
import type { Project } from "./types";

const CAP_HEIGHT: Record<string, number> = { Arial: 0.716, Montserrat: 0.7, "PT Serif": 0.7, Oswald: 0.81, "Roboto Condensed": 0.711, "Golos Text": 0.7 };

/** Заглавная буква видна свободно, если занимает не меньше 15 угловых минут. */
const COMFORT = 1 / Math.tan((15 / 60) * (Math.PI / 180));

/** С какого расстояния (м) свободно читается текст размером size на экране шириной screen (м). */
export function readableFrom(size: number, font: string, screen: number): number {
  return ((size * (CAP_HEIGHT[font] ?? 0.7)) / 1920) * screen * COMFORT;
}

// TODO: свет в зале ослабляет контраст, а здесь он как на мониторе: docs/ROADMAP.md, раздел 1
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

export interface Remark {
  kind: "empty" | "many" | "small" | "shrunk" | "contrast";
  text: string;
}

export function review(s: ShowSlide, p: Project, scene: Scene): Remark[] {
  if (s.type === "logo") return [];
  if (!s.lines.some((l) => l.trim())) return [{ kind: "empty", text: "Слайд пустой. На экране будет только фон." }];
  const style = { ...p.style, ...s.style };
  const out: Remark[] = [];
  const { fit } = scene;
  if (fit.lines > 6) out.push({ kind: "many", text: `${fit.lines} строк на слайде. Зал не успеет прочитать, разделите слайд.` });
  if (fit.shrunk) out.push({ kind: "shrunk", text: `Текст не помещался, шрифт уменьшен до ${Math.round(fit.size)}.` });
  if (fit.size < 48) out.push({ kind: "small", text: "Мелкий текст: с последних рядов его не прочтут." });
  const b = style.background;
  const behind = b.kind === "rock" ? "#1B1A18" : b.kind === "sunset" ? "#35241C" : b.color;
  let ratio = contrast(style.color, behind);
  if (b.kind === "image") {
    // Что на картинке, неизвестно: берём её средний цвет и затемняем.
    const light = luminance(b.color) * (1 - b.dim) ** 2.2;
    const [x, y] = [luminance(style.color), light].sort((m, n) => n - m) as [number, number];
    ratio = (x + 0.05) / (y + 0.05);
  }
  if (ratio < 4.5) {
    out.push({ kind: "contrast", text: b.kind === "image" ? "Текст сливается с картинкой. Затемните её сильнее." : "Текст сливается с фоном. Выберите более контрастный цвет." });
  }
  return out;
}
