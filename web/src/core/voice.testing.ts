import type { Word } from "./types";

/** «слово слово [1.2] слово{0.4}»: в скобках пауза, в фигурных уверенность. */
export function voice(text: string): Word[] {
  let t = 0;
  const out: Word[] = [];
  for (const token of text.split(/\s+/).filter(Boolean)) {
    const pause = /^\[([\d.]+)\]$/.exec(token);
    if (pause) {
      t += Number(pause[1]);
      continue;
    }
    const m = /^(.*?)(?:\{([\d.]+)\})?$/.exec(token)!;
    out.push({ w: m[1]!, s: t, e: t + 0.4, p: Number(m[2] ?? 0.95) });
    t += 0.45;
  }
  return out;
}
