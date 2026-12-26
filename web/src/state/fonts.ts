/** Шрифты: загрузка, измерение ширины строк, связь имени шрифта с CSS. */
import { useEffect, useState } from "react";
import { knowsDescent, learnDescent, type Measure } from "../core/scene";

const BUNDLED = ["Montserrat", "Roboto Condensed", "Golos Text", "Oswald", "PT Serif"];

/** На телефонах нет Arial: вместо него встроенный Arimo с теми же ширинами букв. */
export const cssFamily = (font: string) => (font === "Arial" ? `Arial, "Skala Arial", sans-serif` : `"${font}", Arial, "Skala Arial", sans-serif`);

const BASE = 200;
const widths = new Map<string, number>();
const ready = new Set<string>();
let context: CanvasRenderingContext2D | null = null;

function canvas(): CanvasRenderingContext2D {
  return (context ??= document.createElement("canvas").getContext("2d")!);
}

export const measure: Measure = (text, font, size, bold, tracking = 0) => {
  const key = `${font}|${bold}|${text}`;
  let w = widths.get(key);
  if (w === undefined) {
    const c = canvas();
    c.font = `${bold ? 700 : 400} ${BASE}px ${cssFamily(font)}`;
    w = c.measureText(text).width / BASE;
    if (widths.size > 20_000) widths.clear();
    widths.set(key, w);
  }
  return w * size + tracking * text.length;
};

export async function loadFont(font: string): Promise<void> {
  if (ready.has(font)) return;
  const names = font === "Arial" ? ["Skala Arial"] : BUNDLED.includes(font) ? [font] : [];
  await Promise.all(names.flatMap((n) => [400, 700].map((w) => document.fonts.load(`${w} 40px "${n}"`, "АяӘқі").catch(() => []))));
  for (const key of widths.keys()) if (key.startsWith(`${font}|`)) widths.delete(key);
  if (!knowsDescent(font)) {
    const c = canvas();
    c.font = `700 ${BASE}px ${cssFamily(font)}`;
    const d = c.measureText("Щ").fontBoundingBoxDescent;
    if (Number.isFinite(d)) learnDescent(font, d / BASE);
  }
  ready.add(font);
}

/** Меняется, когда нужные шрифты загрузились: пора пересчитать переносы. */
export function useFonts(fonts: string[]): number {
  const key = [...new Set(["Roboto Condensed", ...fonts])].sort().join("|");
  const [version, setVersion] = useState(0);
  useEffect(() => {
    let live = true;
    const wanted = key.split("|").filter((f) => !ready.has(f));
    if (wanted.length) void Promise.all(wanted.map(loadFont)).then(() => live && setVersion((v) => v + 1));
    return () => {
      live = false;
    };
  }, [key]);
  return version;
}
