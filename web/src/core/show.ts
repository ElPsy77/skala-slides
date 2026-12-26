/** Показ: где мы сейчас, что делает каждая клавиша и какой формы кадр нужен экрану. */

import type { View } from "./scene";

export interface Show {
  index: number;
  black: boolean;
}
export type Command = { type: "go"; by: number } | { type: "to"; index: number } | { type: "black" } | { type: "end" };

export function reduce(s: Show, c: Command, count: number): Show {
  const inside = (i: number) => Math.max(0, Math.min(count - 1, i));
  if (c.type === "black") return { ...s, black: !s.black };
  if (c.type === "go") return { index: inside(s.index + c.by), black: false };
  if (c.type === "to") return { index: inside(c.index), black: false };
  return s;
}

interface Key {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

const NEXT: Command = { type: "go", by: 1 };
const BACK: Command = { type: "go", by: -1 };
/** Те же клавиши, что в PowerPoint: их шлют и пульты для презентаций. */
const KEYS: Record<string, Command> = {
  ArrowRight: NEXT, ArrowDown: NEXT, PageDown: NEXT, " ": NEXT, Enter: NEXT,
  ArrowLeft: BACK, ArrowUp: BACK, PageUp: BACK, Backspace: BACK,
  Home: { type: "to", index: 0 }, End: { type: "to", index: Infinity }, Escape: { type: "end" },
};

/** digits — уже набранные цифры номера слайда. */
export function press(digits: string, k: Key): { digits: string; command?: Command } {
  if (k.ctrlKey || k.metaKey || k.altKey) return { digits };
  if (/^\d$/.test(k.key)) return { digits: (digits + k.key).slice(-4) };
  if (k.key === "Enter" && digits) return { digits: "", command: { type: "to", index: Math.max(0, Number(digits) - 1) } };
  if (k.code === "KeyB" || k.code === "Period") return { digits: "", command: { type: "black" } };
  const command = KEYS[k.key];
  return command ? { digits: "", command } : { digits };
}

/** Кадр той же формы, что и экран. Меньшая мера привязана к образцу, поэтому буквы не мельчают. */
export function viewFor(width: number, height: number): View {
  if (!(width > 0 && height > 0)) return { width: 1920, height: 1080 };
  if (width < height) return { width: 1080, height: Math.round((1080 * height) / width) };
  const ratio = width / height;
  return ratio >= 16 / 9 ? { width: Math.round(1080 * ratio), height: 1080 } : { width: 1920, height: Math.round(1920 / ratio) };
}
