/** Ведёт пальцем по готовому тексту вслед за записью: какую строку сейчас поют и какие слова при этом слышны.
 *  Поют не всегда так, как написано: припев повторяют, куплет пропускают, последнюю строку тянут дважды. Поэтому с конца
 *  любой строки можно перейти к началу любой другой, но бесплатно только к следующей. Побеждает самый дешёвый путь по всей записи. */

import { editDistance } from "./text";

export interface Pair {
  /** Место слова в строке. null: в тексте такого слова нет. */
  mine: number | null;
  /** Место слова в записи. null: слово не услышано. */
  heard: number | null;
}
export interface Sung {
  /** Номер строки, если считать подряд по всем частям. */
  line: number;
  pairs: Pair[];
}

const EXTRA = 1; // в записи есть лишнее слово
const MISSED = 1; // слово из текста не услышано
const OTHER = 1.5; // на его месте другое: дешевле, чем «не услышано» и «лишнее» вместе
const AGAIN = 1.5; // та же строка ещё раз
const TO_PART = 2.5; // с конца части к началу любой другой
const TO_LINE = 4; // из любого места в любое

/** Насколько одно слово похоже на другое: 0 то же, OTHER совсем другое. */
function difference(a: string, b: string): number {
  if (a === b) return 0;
  const d = editDistance(a, b) / Math.max(a.length, b.length);
  return d <= 0.5 ? d : OTHER;
}

const enum Step { None, Pair, Extra, Missed, Start }

// TODO: идти за живым пением слово за словом, а не по всей записи сразу: docs/ROADMAP.md, раздел 3
/** parts: слова строк каждой части, уже приведённые к общему виду. order: как части идут в тексте. */
export function follow(parts: string[][][], order: number[], heard: string[]): Sung[] {
  const lines = parts.flat();
  if (!heard.length || !lines.some((l) => l.length)) return [];
  const opens = new Set<number>(); // первые строки частей
  const ends = new Set<number>(); // последние строки частей
  const firstOf: number[] = [];
  parts.reduce((at, p, i) => {
    firstOf[i] = at;
    opens.add(at);
    ends.add(at + p.length - 1);
    return at + p.length;
  }, 0);
  /** Из каких строк сюда приходят сами собой: из предыдущей или с конца части, за которой эта стоит в тексте. */
  const before = lines.map((_, i) => (opens.has(i) ? [] : [i - 1]));
  order.forEach((p, i) => {
    const next = order[i + 1];
    if (next !== undefined && parts[p]?.length && parts[next]?.length) before[firstOf[next]!]!.push(firstOf[p]! + parts[p]!.length - 1);
  });

  const base: number[] = []; // где в общем ряду начинается строка: у строки из n слов n + 1 место
  let size = 0;
  for (const l of lines) {
    base.push(size);
    size += l.length + 1;
  }
  const end = (l: number) => base[l]! + lines[l]!.length;
  const known = new Map<string, number>();
  const cost = (a: string, b: string) => {
    const key = `${a}\n${b}`;
    let c = known.get(key);
    if (c === undefined) known.set(key, (c = difference(a, b)));
    return c;
  };

  const count = heard.length + 1;
  const steps = new Uint8Array(count * size);
  const from = new Int32Array(count * lines.length).fill(-1); // откуда пришли к началу строки
  let now = new Float64Array(size).fill(Infinity);
  let was = new Float64Array(size);

  /** Слово записи с номером j - 1 уже учтено: досматриваем пропуски и переходы между строками. */
  const settle = (j: number) => {
    const row = j * size;
    const skip = (l: number) => {
      for (let i = base[l]! + 1; i <= end(l); i++) {
        if (now[i - 1]! + MISSED < now[i]!) {
          now[i] = now[i - 1]! + MISSED;
          steps[row + i] = Step.Missed;
        }
      }
    };
    lines.forEach((_, l) => skip(l));
    // Второй заход нужен, когда строка пропущена целиком: её конец стал ближе уже после первого.
    for (let round = 0, better = true; better && round < 3; round++) {
      better = false;
      let [any, closing] = [-1, -1];
      lines.forEach((_, l) => {
        if (any < 0 || now[end(l)]! < now[end(any)]!) any = l;
        if (ends.has(l) && (closing < 0 || now[end(l)]! < now[end(closing)]!)) closing = l;
      });
      lines.forEach((words, m) => {
        if (!words.length) return;
        let [best, source] = [now[end(any)]! + TO_LINE, any];
        const offer = (l: number, price: number) => {
          if (now[end(l)]! + price < best) [best, source] = [now[end(l)]! + price, l];
        };
        if (opens.has(m) && closing >= 0) offer(closing, TO_PART);
        offer(m, AGAIN);
        for (const l of before[m]!) offer(l, 0);
        if (best >= now[base[m]!]!) return;
        now[base[m]!] = best;
        steps[row + base[m]!] = Step.Start;
        from[j * lines.length + m] = source;
        skip(m);
        better = true;
      });
    }
  };

  // С чего начинают: обычно с первой строки, реже с начала другой части.
  lines.forEach((_, m) => (now[base[m]!] = m === firstOf[order[0] ?? 0] ? 0 : opens.has(m) ? TO_PART : TO_LINE));
  settle(0);
  for (let j = 1; j < count; j++) {
    [was, now] = [now, was];
    const word = heard[j - 1]!;
    const row = j * size;
    lines.forEach((words, l) => {
      const at = base[l]!;
      now[at] = was[at]! + EXTRA;
      steps[row + at] = Step.Extra;
      for (let k = 1; k <= words.length; k++) {
        const pair = was[at + k - 1]! + cost(words[k - 1]!, word);
        const extra = was[at + k]! + EXTRA;
        now[at + k] = Math.min(pair, extra);
        steps[row + at + k] = pair <= extra ? Step.Pair : Step.Extra;
      }
    });
    settle(j);
  }

  // Лучшее место, где запись закончилась. Недопетый остаток строки не прощаем.
  let [line, k, best] = [0, 0, Infinity];
  lines.forEach((words, l) => {
    for (let i = 0; i <= words.length; i++) {
      const total = now[base[l]! + i]! + (i ? (words.length - i) * MISSED : 0);
      if (total < best) [line, k, best] = [l, i, total];
    }
  });

  const out: Sung[] = [];
  let pairs: Pair[] = [];
  for (let i = lines[line]!.length - 1; i >= k; i--) if (k > 0) pairs.push({ mine: i, heard: null });
  const close = () => {
    if (pairs.some((p) => p.heard !== null)) out.push({ line, pairs: pairs.reverse() });
    pairs = [];
  };
  for (let j = heard.length; ; ) {
    const step = steps[j * size + base[line]! + k]!;
    if (step === Step.Pair) pairs.push({ mine: --k, heard: --j });
    else if (step === Step.Extra) pairs.push({ mine: null, heard: --j });
    else if (step === Step.Missed) pairs.push({ mine: --k, heard: null });
    else {
      const source = from[j * lines.length + line]!;
      close();
      if (step === Step.None || source < 0) break;
      line = source;
      k = lines[line]!.length;
    }
  }
  return out.reverse();
}
