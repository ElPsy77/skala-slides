/** Чистка и сравнение строк. Правила взяты из образца: строка с большой буквы, без точек и запятых в конце. */

const FIRST_LETTER = /^([^\p{L}\p{N}]*)(\p{L})/u;

export function tidyLine(line: string): string {
  let s = line.replace(/[\s\u00a0\u200b]+/gu, " ").trim();
  s = s.replace(/\.{2,}/g, "…").replace(/"([^"]+)"/g, "«$1»");
  s = s.replace(/^[-–—]+\s*/, "— ").replace(/ [-–—]+ /g, " — ").replace(/ [-–—]+$/, " —");
  s = s.replace(/\s+([,.!?;:…»)])/g, "$1").replace(/([«(])\s+/g, "$1");
  s = s.replace(/([,;:!?…])(?=[\p{L}«(])/gu, "$1 ").replace(/(\p{Ll})\.(?=\p{Lu})/gu, "$1. ");
  s = s.replace(/[,.;:\s]+$/, "");
  return s.replace(FIRST_LETTER, (_, before: string, letter: string) => before + letter.toUpperCase());
}

/** Вид строки для сравнения: без регистра, знаков и разницы между е и ё. */
export function normalize(line: string): string {
  return line
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Латинские буквы, которые в казахском и русском тексте выглядят своими: их оставляют чужие раскладки и сайты. */
const TWINS: Record<string, string> = { a: "а", b: "в", c: "с", e: "е", h: "һ", i: "і", k: "к", m: "м", o: "о", p: "р", t: "т", x: "х", y: "у", "ə": "ә" };

/** Слово для сверки с записью: только то, что слышно. Регистр, знаки, апостроф, дефис и ё ничего не меняют,
 *  а «Құдай» и «Кудай» остаются разными: это уже ошибка в тексте. */
export function sameLetters(word: string): string {
  const s = word.normalize("NFC").toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, "");
  return /[а-яәғқңөұүһі]/u.test(s) ? s.replace(/[abcehikmoptxyə]/g, (c) => TWINS[c]!) : s;
}

export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

/** Одно и то же слово с точностью до ошибки распознавания. Ждёт уже нормализованные слова. */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const longest = Math.max(a.length, b.length);
  if (longest < 4 || Math.abs(a.length - b.length) > 2) return false;
  return editDistance(a, b) / longest <= 0.2;
}

/** Похожесть строк от 0 до 1: и по буквам, и по совпавшим словам. */
export function similarity(a: string, b: string): number {
  const x = normalize(a);
  const y = normalize(b);
  if (x === y) return 1;
  if (!x || !y) return 0;
  const letters = 1 - editDistance(x, y) / Math.max(x.length, y.length);
  const p = x.split(" ");
  const q = y.split(" ");
  let row = new Array<number>(q.length + 1).fill(0);
  for (const w of p) {
    const next = [0];
    q.forEach((v, j) => next.push(sameWord(w, v) ? row[j]! + 1 : Math.max(row[j + 1]!, next[j]!)));
    row = next;
  }
  return (letters + row[q.length]! / Math.max(p.length, q.length)) / 2;
}

const forms = (text: string) => text.split(/\s+/);

const HOLY = new Set([
  ...forms("ты тебя тебе тобой тобою твой твоя твоё твое твои твоего твоей твоему твоим твоими твоих твоём твоем твою твоею"),
  ...forms("бог бога богу богом боге боже господь господа господу господом господе господи господень господня господне господней"),
  ...forms("иисус иисуса иисусу иисусом иисусе христос христа христу христом христе"),
  ...forms("спаситель спасителя спасителю спасителем спасителе создатель создателя создателю создателем искупитель искупителя"),
  ...forms("всевышний всевышнего всевышнему всевышним"),
  ...forms("сен сені сенің саған сенен сенімен сенде сендей өзіңді өзіңе өзіңнің"),
  ...forms("құдай құдайым құдайдың құдайға құдайды құдайдан құдаймен тәңір тәңірім тәңірдің иса исаның исаға исаны"),
  ...forms("мәсіх мәсіхтің мәсіхке мәсіхті ием иеміз жаратқан жаратушы"),
]);
const SPIRIT = /(?<!\p{L})(свят(?:ой|ого|ому|ым|ом) дух(?:а|у|ом|е)?|дух(?:а|у|ом|е)? свят(?:ой|ого|ому|ым|ом)|киелі рух(?:ың|тың|қа|ты|пен)?)(?!\p{L})/gu;

const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** «ты мой бог» → «Ты мой Бог». Возвращает и число замен, чтобы показать его до нажатия. */
export function capitalizeHoly(text: string): { text: string; changes: number } {
  let changes = 0;
  const bump = (word: string) => {
    if (word === upper(word)) return word;
    changes++;
    return upper(word);
  };
  const out = text
    .replace(SPIRIT, (pair) => pair.split(" ").map(bump).join(" "))
    .replace(/\p{L}+/gu, (word) => (HOLY.has(word) ? bump(word) : word));
  return { text: out, changes };
}

/** Текст из файла: UTF-8, UTF-16 или windows-1251, в которой сохранял старый Блокнот. */
export function decodeText(bytes: Uint8Array): string {
  const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "";
  if (wide) return new TextDecoder(wide).decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1251").decode(bytes);
  }
}

/** Есть ли буквы, которых нет в русском алфавите. */
export const hasKazakh = (text: string): boolean => /[әғқңөұүһі]/iu.test(text);
