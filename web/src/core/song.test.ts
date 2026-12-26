import { describe, expect, test } from "vitest";
import anthem from "./fixtures/kk_anthem_words.json";
import { alignWords, draftFromWords, linesFromWords } from "./song";
import type { Word } from "./types";
import { voice } from "./voice.testing";

const texts = (words: Word[], max = 40) => linesFromWords(words, max).map((l) => l.text);

describe("слова в строки", () => {
  test("по паузам", () => {
    expect(texts(voice("утро встаёт над спящей горой [1.0] свет разливается тихо вдаль [1.1] Ты говоришь как прежде со мной [0.9] тает под солнцем моя печаль"))).toEqual([
      "Утро встаёт над спящей горой", "Свет разливается тихо вдаль", "Ты говоришь как прежде со мной", "Тает под солнцем моя печаль",
    ]);
  });
  test("короткая пауза внутри строки её не рвёт", () => {
    expect(texts(voice("Над горой [0.7] облако [0.4] не тает. [2.0] Над рекой [0.7] голоса [0.4] умолкли."))).toEqual([
      "Над горой облако не тает", "Над рекой голоса умолкли",
    ]);
  });
  test("слишком длинное без пауз делится по знакам", () => {
    const out = texts(voice("Где же дорога домой, если тумана за окнами столько? [1.2] Ты подожди до утра"));
    expect(out).toEqual(["Где же дорога домой", "Если тумана за окнами столько?", "Ты подожди до утра"]);
  });
  test("ни одно слово не теряется", () => {
    const words = anthem as Word[];
    const lines = linesFromWords(words, 40);
    expect(lines[0]!.from).toBe(0);
    lines.slice(1).forEach((l, i) => expect(l.from).toBe(lines[i]!.to));
    expect(lines.at(-1)!.to).toBe(words.length);
    expect(Math.max(...lines.map((l) => l.text.length))).toBeLessThanOrEqual(40);
  });
});

describe("слова в песню", () => {
  const V1 = "утро встаёт над спящей горой [1] свет разливается тихо вдаль [1] Ты говоришь как прежде со мной [1] тает под солнцем моя печаль [2]";
  const V2 = "вечер укроет долины внизу [1] звёзды зажгутся опять вверху [1] имя Твоё я с собой несу [1] песню пою в тишине ночной [2]";
  const C = (x: string) => `радость моя навеки в Тебе [1] сердце моё опять поёт [1] Ты на моей ${x} всегда [1] крепкая под ногами скала [2]`;

  test("припев хранится один раз, расхождение решается большинством", () => {
    const d = draftFromWords(voice([V1, C("стране{0.5}"), V2, C("стороне"), C("стороне")].join(" ")), 40);
    expect(d.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse"]);
    expect(d.order).toEqual([0, 1, 2, 1, 1]);
    expect(d.parts[1]!.lines[2]).toBe("Ты на моей стороне всегда");
  });

  test("в каждом припеве своя ошибка: слово берётся у большинства", () => {
    const again = (a: string, b: string, c: string) => `${a} моя навеки в Тебе [1] сердце моё опять ${b} [1] Ты на моей ${c} всегда [1] крепкая под ногами скала [2]`;
    const d = draftFromWords(voice([V1, again("родость", "поёт", "стороне"), V2, again("радость", "поет", "стороне"), again("радость", "поёт", "стране")].join(" ")), 40);
    expect(d.parts[1]!.lines.slice(0, 3)).toEqual(["Радость моя навеки в Тебе", "Сердце моё опять поёт", "Ты на моей стороне всегда"]);
  });
  test("припев с другой последней строкой не теряет её", () => {
    const d = draftFromWords(voice([V1, C("стороне"), V2, C("стороне").replace("крепкая под ногами скала", "и вовек не умолкнет песня")].join(" ")), 40);
    const sung = d.order.flatMap((i) => d.parts[i]!.lines);
    expect(sung).toContain("Крепкая под ногами скала");
    expect(sung).toContain("И вовек не умолкнет песня");
    expect(d.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse", "chorus"]);
  });

  test("настоящая запись гимна: два куплета и общий припев", () => {
    const d = draftFromWords(anthem as Word[], 40);
    expect(d.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse"]);
    expect(d.order.slice(0, 4)).toEqual([0, 1, 2, 1]);
    expect(d.parts[0]!.lines.join(" ")).toMatch(/^Алтын күн аспаны/);
    expect(d.parts[1]!.lines.join(" ")).toContain("Гүлің болып егілемін");
  });
});

describe("привязка исправленного текста к записи", () => {
  const words = voice("сердце моё поёт{0.4} [1] Ты навеки на моей стране{0.3}");
  test("время строки и уверенность слов", () => {
    const [a, b] = alignWords(["Сердце моё поёт", "Ты навеки на моей стороне"], words);
    expect(a).toMatchObject({ s: words[0]!.s, e: words[2]!.e });
    expect(a!.tokens.map((t) => t.p)).toEqual([0.95, 0.95, 0.4]);
    // Исправленное слово больше не под сомнением, но время сохраняет.
    expect(b!.tokens.at(-1)).toMatchObject({ text: "стороне", p: undefined, s: words.at(-1)!.s });
  });
  test("дописанная строка не ломает соседние", () => {
    const [a, b, c] = alignWords(["Сердце моё поёт", "Аллилуйя", "Ты навеки на моей стороне"], words);
    expect(a!.e).toBe(words[2]!.e);
    expect(b!.s).toBeUndefined();
    expect(c!.s).toBe(words[3]!.s);
  });
  test("без записи времени нет", () => {
    expect(alignWords(["Свят"], [])).toEqual([{ tokens: [{ text: "Свят" }] }]);
  });
});
