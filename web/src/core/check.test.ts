import { produce } from "immer";
import { describe, expect, test } from "vitest";
import * as c from "./check";
import anthem from "./fixtures/kk_anthem_words.json";
import { parseLyrics } from "./lyrics";
import type { Review } from "./review";
import { reviewFromDraft } from "./review";
import type { Word } from "./types";
import { voice } from "./voice.testing";

/** Готовый текст и то, что услышано в записи. В записи: [пауза], слово{уверенность}. */
const review = (text: string, sung: string | Word[]): Review => reviewFromDraft(parseLyrics(text), { words: typeof sung === "string" ? voice(sung) : sung, given: true });
const check = (text: string, sung: string | Word[]) => c.compare(review(text, sung));
/** «текст | услышано | состояние» для каждой строки таблицы. */
const table = (x: c.Check) => x.parts.flatMap((p) => p.rows.map((r) => [r.mine.map((b) => b.text).join(" "), r.heard.map((b) => b.text).join(" "), r.state].join(" | ")));
const open = (x: c.Check) => table({ ...x, parts: x.parts.map((p) => ({ ...p, rows: p.rows.filter((r) => r.state !== "same") })) });

const TEXT = `Песня рассвета

1 куплет
Утро встаёт над спящей горой
Свет разливается тихо вдаль

Припев
Радость моя навеки в Тебе
Сердце моё опять поёт
Ты на моей стороне всегда

2 куплет
Вечер укроет долины внизу
Звёзды зажгутся опять вверху

Припев`;
const V1 = "утро встаёт над спящей горой [1] свет разливается тихо вдаль [2]";
const C = "радость моя навеки в Тебе [1] сердце моё опять поёт [1] Ты на моей стороне всегда [2]";
const V2 = "вечер укроет долины внизу [1] звёзды зажгутся опять вверху [2]";
const SUNG = [V1, C, V2, C].join(" ");

describe("текст совпадает с записью", () => {
  test("полностью: проверять нечего", () => {
    const x = check(TEXT, SUNG);
    expect(open(x)).toEqual([]);
    expect(x).toMatchObject({ open: 0, stranger: false, sung: null });
    expect(x.known).toBe(1);
    expect(x.parts.map((p) => [p.name, p.times.length])).toEqual([["1 куплет", 1], ["Припев", 2], ["2 куплет", 1]]);
  });
  test("регистр, знаки, пробелы, апострофы, дефисы и ё ошибками не считаются", () => {
    const x = check("РАДОСТЬ моя — навеки: в Тебе!\nКое-где поёт «соловей»…\nДон’т край\nЕр деген сөз", "радость моя, навеки в тебе. [1] где кое [1] дон'т край");
    expect(open(x).filter((r) => /РАДОСТЬ|Дон/.test(r))).toEqual([]);
    expect(open(check("Кое-где поёт «соловей»", "кое где поет соловей"))).toEqual([]);
    expect(open(check("Ежелден ер деген", "ежелден ердеген."))).toEqual([]);
    expect(open(check("Менiң елiм", "менің елім"))).toEqual([]); // в тексте латинская i
  });
  test("настоящая запись: ошибка распознавания в одном припеве из трёх вопросов не вызывает", () => {
    const text = "Алтын күн аспаны, алтын дән даласы,\nЕрліктің дастаны, еліме қарашы!\nЕжелден ер деген, даңқымыз шықты ғой.\nНамысын бермеген, қазағым мықты ғой!\n\nҚайырмасы\nМенің елім, менің елім,\nГүлің болып егілемін,\nЖырың болып төгілемін, елім!\nТуған жерім менің Қазақстаным!\n\nҰрпаққа жол ашқан, кең байтақ жерім бар.\nБірлігі жарасқан, тәуелсіз елім бар.\nҚарсы алған уақытты мәңгілік досындай.\nБіздің ел бақытты, біздің ел осындай!\n\nҚайырмасы";
    const x = check(text, anthem as Word[]);
    expect(open(x)).toEqual([]);
    expect(x.sung!.names).toEqual(["1 куплет", "Припев", "2 куплет", "Припев", "Припев"]);
  });
});

describe("расхождения", () => {
  test("заменённое слово: видно, где именно", () => {
    const x = check(TEXT, SUNG.replaceAll("стороне", "стране"));
    expect(open(x)).toEqual(["Ты на моей стороне всегда | Ты на моей стране всегда | differs"]);
    const row = x.parts[1]!.rows[2]!;
    expect(row.mine).toEqual([{ text: "Ты на моей", off: false }, { text: "стороне", off: true }, { text: "всегда", off: false }]);
    expect(row.heard).toEqual([{ text: "Ты на моей", off: false }, { text: "стране", off: true }, { text: "всегда", off: false }]);
    expect(x.open).toBe(1);
  });
  test("слово из текста не услышано", () => {
    expect(open(check(TEXT, SUNG.replace("спящей ", "")))).toEqual(["Утро встаёт над спящей горой | утро встаёт над горой | differs"]);
  });
  test("в записи лишнее слово", () => {
    const x = check(TEXT, SUNG.replaceAll("Тебе", "Тебе одном"));
    expect(open(x)).toEqual(["Радость моя навеки в Тебе | радость моя навеки в Тебе одном | differs"]);
    expect(x.parts[1]!.rows[0]!.heard.at(-1)).toEqual({ text: "одном", off: true });
  });
  test("целая строка другая: одна строка таблицы, а не «пропало» и «лишнее» отдельно", () => {
    expect(open(check(TEXT, SUNG.replace("свет разливается тихо вдаль", "песня летит к небесам как птица")))).toEqual(["Свет разливается тихо вдаль | песня летит к небесам как птица | differs"]);
  });
  test("в записи есть строка, которой в тексте нет", () => {
    const x = check(TEXT, `${V1} и поёт земля вся славу Тебе [2] ${C} ${V2} ${C}`);
    expect(open(x)).toEqual([" | и поёт земля вся славу Тебе | extra"]);
    expect(x.parts[0]!.rows.at(-1)!.state).toBe("extra");
  });
  test("строку из текста не поют, часть целиком не поют", () => {
    const x = check(`${TEXT}\n\nМост\nПесня летит над землёй\nПесня летит до небес`, SUNG.replace(" [1] звёзды зажгутся опять вверху", ""));
    expect(open(x)).toEqual(["Звёзды зажгутся опять вверху |  | silent", "Песня летит над землёй |  | silent", "Песня летит до небес |  | silent"]);
    expect(x.parts.map((p) => p.silent)).toEqual([false, false, false, true]);
    expect(x.open).toBe(2); // строка и целая часть
  });
  test("казахская буква вместо русской: разница в написании видна", () => {
    expect(open(check("Кудай біздің пана", "Құдай біздің пана"))).toEqual(["Кудай біздің пана | Құдай біздің пана | differs"]);
  });
  test("программа расслышала слово неуверенно: это не повод тревожить человека", () => {
    const x = check(TEXT, SUNG.replace("тихо", "лихо{0.4}"));
    expect(open(x)).toEqual(["Свет разливается тихо вдаль | свет разливается лихо вдаль | unsure"]);
    expect(x.open).toBe(0);
  });
});

describe("припев", () => {
  test("слово услышано неверно в одном повторе, а в другом верно: текст подтверждён", () => {
    expect(open(check(TEXT, [V1, C.replace("стороне", "стране"), V2, C].join(" ")))).toEqual([]);
  });
  test("одинаковые строки не удаляются и не считаются ошибкой", () => {
    const text = "Припев\nСвят, свят Господь\nСвят, свят Господь\nПесню Тебе пою";
    const x = check(text, "свят свят Господь [1] свят свят Господь [1] песню Тебе пою");
    expect(table(x)).toEqual(["Свят, свят Господь | свят свят Господь | same", "Свят, свят Господь | свят свят Господь | same", "Песню Тебе пою | песню Тебе пою | same"]);
  });
  test("в последнем припеве поют другую строку", () => {
    const x = check(TEXT, [V1, C, V2, C.replace("Ты на моей стороне всегда", "и до конца не умолкну я")].join(" "));
    expect(open(x)).toEqual(["Ты на моей стороне всегда | и до конца не умолкну я | differs"]);
    expect(x.parts[1]!.rows.find((r) => r.state === "differs")).toMatchObject({ only: 2 });
  });
  test("припев повторили лишний раз: слова те же, другой порядок", () => {
    const x = check(TEXT, [V1, C, C, V2, C].join(" "));
    expect(open(x)).toEqual([]);
    expect(x.sung!.names).toEqual(["1 куплет", "Припев", "Припев", "2 куплет", "Припев"]);
    expect(x.open).toBe(1);
  });
});

test("запись от другой песни: программа говорит об этом, а не показывает сорок ошибок", () => {
  const x = check(TEXT, "ветер по полю листья несёт [1] завтра дорога нас позовёт [1] я не боюсь ни ночи ни дня [1] дом мой не здесь и не вдали [1] там где горит огонь [1] небо поёт со мной");
  expect(x.stranger).toBe(true);
  expect(x.known).toBeLessThan(0.3);
  expect(x.sung).toBeNull();
});

test("слов в записи почти нет: чужой её не называем", () => {
  expect(check(TEXT, "утро встаёт").stranger).toBe(false);
  expect(c.compare(review(TEXT, [])).parts.flatMap((p) => p.rows)).toEqual([]);
});

describe("решения человека", () => {
  const start = () => review(TEXT, SUNG.replaceAll("стороне", "стране").replace("спящей ", ""));
  const rows = (r: Review) => c.compare(r).parts.flatMap((p) => p.rows).filter((x) => x.state === "differs" && !x.settled);
  const line = (r: Review, part: number, n: number) => r.parts[part]!.text.split("\n")[n];

  test("пока человек не решил, его текст не меняется", () => {
    const r = start();
    const before = structuredClone(r);
    expect(rows(r)).toHaveLength(2);
    expect(r).toEqual(before);
  });
  test("оставить свой текст: вопрос снят, строка та же", () => {
    const before = start();
    const r = produce(before, (d) => c.keepMine(d, rows(before)[1]!));
    expect(line(r, 1, 2)).toBe("Ты на моей стороне всегда");
    expect(rows(r)).toHaveLength(1);
    expect(c.compare(r).open).toBe(1);
  });
  test("взять услышанное: меняются только слова, которые разошлись, знаки и заглавные остаются", () => {
    const text = "Припев\nРадость моя, навеки в Тебе!\nТы — на моей Стороне, всегда";
    const r = review(text, "радость моя на века в Тебе [1] Ты на моей земле всегда");
    const x = c.compare(r).parts[0]!.rows;
    const after = produce(r, (d) => x.forEach((row) => c.takeHeard(d, row)));
    expect(after.parts[0]!.text).toBe("Радость моя, на века в Тебе!\nТы — на моей Земле, всегда");
    expect(c.compare(after).open).toBe(0);
  });
  test("исправить вручную: спрашивать об этой строке больше не о чем", () => {
    const before = start();
    const r = produce(before, (d) => c.rewrite(d, rows(before)[1]!, "Ты у меня на стороне всегда"));
    expect(line(r, 1, 2)).toBe("Ты у меня на стороне всегда");
    expect(rows(r)).toHaveLength(1);
  });
  test("взять строку, которой не было в тексте, и убрать строку, которую не поют", () => {
    const more = review(TEXT, `${V1} и поёт земля вся славу Тебе [2] ${C} ${V2} ${C}`);
    const extra = c.compare(more).parts[0]!.rows.at(-1)!;
    expect(produce(more, (d) => c.takeHeard(d, extra)).parts[0]!.text).toBe("Утро встаёт над спящей горой\nСвет разливается тихо вдаль\nИ поёт земля вся славу Тебе");
    const less = review(TEXT, SUNG.replace(" [1] звёзды зажгутся опять вверху", ""));
    const silent = c.compare(less).parts[2]!.rows.at(-1)!;
    expect(produce(less, (d) => c.takeHeard(d, silent)).parts[2]!.text).toBe("Вечер укроет долины внизу");
    expect(c.compare(produce(less, (d) => c.keepMine(d, silent))).open).toBe(0);
  });
  test("другая строка только в последнем припеве: остальные припевы не меняются", () => {
    const r = review(TEXT, [V1, C, V2, C.replace("Ты на моей стороне всегда", "и до конца не умолкну я")].join(" "));
    const row = c.compare(r).parts[1]!.rows.find((x) => x.state === "differs")!;
    const after = produce(r, (d) => c.takeHeard(d, row));
    const sung = after.order.map((o) => after.parts.find((p) => p.id === o.part)!.text.split("\n").at(-1));
    expect(sung).toEqual(["Свет разливается тихо вдаль", "Ты на моей стороне всегда", "Звёзды зажгутся опять вверху", "И до конца не умолкну я"]);
    expect(c.compare(after).open).toBe(0);
  });
  test("порядок частей из записи: части те же, ничего не пропало", () => {
    const r = review(`${TEXT}\n\nМост\nПесня летит над землёй\nПесня летит до небес`, [V1, C, C, V2, C].join(" "));
    const after = produce(r, (d) => c.takeOrder(d, c.compare(r).sung!));
    expect(after.order.map((o) => after.parts.findIndex((p) => p.id === o.part))).toEqual([0, 1, 1, 2, 1, 3]);
    expect(after.parts.map((p) => p.text)).toEqual(r.parts.map((p) => p.text));
    expect(c.compare(after).sung).toBeNull();
    expect(c.compare(produce(r, (d) => c.keepOrder(d, c.compare(r).sung!))).sung).toMatchObject({ settled: true });
  });
});

describe("текст без пометок", () => {
  const LINES = TEXT.split("\n").filter((l) => l && !/куплет|Припев|Песня рассвета/.test(l));
  test("припев находится по записи: в тексте он написан один раз", () => {
    const r = review(`${LINES.slice(0, 2).join("\n")}\n\n${LINES.slice(2, 5).join("\n")}\n\n${LINES.slice(5).join("\n")}`, SUNG);
    expect(r.parts.map((p) => p.kind)).toEqual(["verse", "verse", "verse"]);
    const found = c.compare(r).sung!;
    expect(found.names).toEqual(["1 куплет", "Припев", "2 куплет", "Припев"]);
    const after = produce(r, (d) => c.takeOrder(d, found));
    expect(after.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse"]);
    expect(after.parts[1]!.text).toBe(LINES.slice(2, 5).join("\n"));
  });
  test("сплошной текст раскладывается на части так, как его поют", () => {
    const r = review(LINES.join("\n"), SUNG);
    expect(r.parts).toHaveLength(1);
    const after = produce(r, (d) => c.takeOrder(d, c.compare(r).sung!));
    expect(after.parts.map((p) => [p.kind, p.text.split("\n").length])).toEqual([["verse", 2], ["chorus", 3], ["verse", 2]]);
    expect(after.parts.map((p) => p.text).join("\n")).toBe(LINES.join("\n"));
    expect(after.order).toHaveLength(4);
  });
});

test("время строки и всех её повторов известно", () => {
  const words = voice(SUNG);
  const x = c.compare(review(TEXT, words));
  expect(x.parts[0]!.rows[1]).toMatchObject({ s: words[5]!.s, e: words[8]!.e });
  expect(x.parts[1]!.times).toEqual([words[9]!.s, words.at(-14)!.s]);
  expect(x.bands.map((b) => b.name)).toEqual(["1 куплет", "Припев", "2 куплет", "Припев"]);
  expect(x.bands[1]).toMatchObject({ kind: "chorus", s: words[9]!.s, e: words[22]!.e });
});
