/** Деление текста: длинной строки на две и длинной части на слайды. */

const set = (text: string) => new Set(text.split(" "));

/** Слова, которыми строку не заканчивают: их продолжение ушло бы на следующую. */
const CLINGS_FORWARD = set(
  "и в во на с со к ко о об обо у а но не ни по за из изо от ото до для без под над при про перед через между " +
    "что чтобы как когда если где куда или либо пусть да лишь только сквозь среди және әрі егер бірақ мына сол осы",
);
const WEAK_END = set("я ты мы вы он она они мой моя моё мое мои мою моей твой твоя твоё твое твои твою твоей свой своя свои свою наш наша наше наши этот эта это эти весь вся всё все менің сенің біздің оның");
/** Слова, которыми строку не начинают. */
const CLINGS_BACK = set("же ли бы б ль ж үшін бен пен да де та те ғой ма ме ба бе па пе сияқты секілді дейін бойы");
/** С этих слов строка начинается естественно. */
const GOOD_START = set("и а но что чтобы когда где куда если ведь или как пусть және бірақ");

const bare = (word: string) => word.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** Насколько хорош разрыв между двумя словами: больше нуля хорошо, меньше плохо. */
export function breakScore(before: string, after: string): number {
  let score = 0;
  if (/[.!?…]["»)]?$/.test(before)) score += 3;
  else if (/[,;:—–]["»)]?$/.test(before)) score += 1.6;
  const a = bare(before);
  const b = bare(after);
  if (CLINGS_FORWARD.has(a) && !/[.!?…,;:]$/.test(before)) score -= 3.5;
  else if (WEAK_END.has(a) && !/[.!?…,;:]$/.test(before)) score -= 1.2;
  if (CLINGS_BACK.has(b)) score -= 3;
  if (GOOD_START.has(b)) score += 0.8;
  return score;
}

/** Лучшее деление n элементов на отрезки. cost(from, to) — цена отрезка [from, to). Возвращает концы. */
export function bestCuts(n: number, cost: (from: number, to: number) => number): number[] {
  const total = [0];
  const from = [0];
  for (let to = 1; to <= n; to++) {
    let best = Infinity;
    let at = to - 1;
    for (let f = to - 1; f >= 0; f--) {
      const c = cost(f, to);
      if (c === Infinity) break;
      if (total[f]! + c < best) [best, at] = [total[f]! + c, f];
    }
    total.push(best);
    from.push(at);
  }
  const cuts: number[] = [];
  for (let at = n; at > 0; at = from[at]!) cuts.unshift(at);
  return cuts;
}

/** Слова строки. Слово длиннее max («ла-ла-ла…») можно делить после дефиса, обычные «где-нибудь» остаются целыми. */
function tokens(line: string, max: number): { text: string; space: boolean }[] {
  return line.split(" ").flatMap((word) => {
    const pieces = word.length > max ? word.split(/(?<=\p{L}-)(?=\p{L})/u) : [word];
    return pieces.map((text, i) => ({ text, space: i === pieces.length - 1 }));
  });
}

/** Строка длиннее max делится на несколько примерно равных по смыслу. */
export function breakLongLine(line: string, max: number): string[] {
  if (line.length <= max) return [line];
  const words = tokens(line, max);
  if (words.length === 1) return [line];
  const ends = [0];
  for (const w of words) ends.push(ends[ends.length - 1]! + w.text.length + Number(w.space));
  const length = (a: number, b: number) => ends[b]! - ends[a]! - Number(words[b - 1]!.space);
  const pieces = Math.ceil(line.length / max);
  const ideal = line.length / pieces;
  const cuts = bestCuts(words.length, (a, b) => {
    const len = length(a, b);
    if (len > max && b - a > 1) return Infinity;
    const shape = ((len - ideal) / ideal) ** 2 * 6 + 2.5;
    return shape - (b < words.length ? breakScore(words[b - 1]!.text, words[b]!.text) : 0);
  });
  return cuts.map((end, i) => line.slice(ends[cuts[i - 1] ?? 0]!, ends[end]! - Number(words[end - 1]!.space)));
}

/** Строки части по слайдам: поровну, лишняя строка достаётся первым слайдам. */
export function splitLines<T>(lines: T[], max: number): T[][] {
  const count = Math.ceil(lines.length / Math.max(1, max));
  const out: T[][] = [];
  let at = 0;
  for (let i = 0; i < count; i++) {
    const size = Math.ceil((lines.length - at) / (count - i));
    out.push(lines.slice(at, at + size));
    at += size;
  }
  return out;
}
