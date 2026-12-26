import { describe, expect, test } from "vitest";
import { draftToText, parseLyrics, readLabel } from "./lyrics";

describe("названия частей", () => {
  test.each([
    ["1 куплет:", { kind: "verse", n: 1, times: 1, rest: "" }],
    ["Куплет 2.", { kind: "verse", n: 2, times: 1, rest: "" }],
    ["[Verse 1]", { kind: "verse", n: 1, times: 1, rest: "" }],
    ["2 куплет 1/2", { kind: "verse", n: 2, piece: [1, 2], times: 1, rest: "" }],
    ["Припев (2 раза):", { kind: "chorus", times: 2, rest: "" }],
    ["Припев 2 раза", { kind: "chorus", times: 2, rest: "" }],
    ["Припев: 2 раза", { kind: "chorus", times: 2, rest: "" }],
    ["ПРИПЕВ x2", { kind: "chorus", times: 2, rest: "" }],
    ["[Chorus]", { kind: "chorus", times: 1, rest: "" }],
    ["Пр.:", { kind: "chorus", times: 1, rest: "" }],
    ["Предприпев", { kind: "prechorus", times: 1, rest: "" }],
    ["Pre-Chorus:", { kind: "prechorus", times: 1, rest: "" }],
    ["Мост:", { kind: "bridge", label: "Мост", times: 1, rest: "" }],
    ["Бридж 2/2", { kind: "bridge", piece: [2, 2], times: 1, rest: "" }],
    ["Кода:", { kind: "outro", label: "Кода", times: 1, rest: "" }],
    ["Қайырмасы:", { kind: "chorus", times: 1, rest: "" }],
    ["1-шумақ", { kind: "verse", n: 1, times: 1, rest: "" }],
    ["Припев: Славь Его", { kind: "chorus", times: 1, rest: "Славь Его" }],
    ["Проигрыш", { kind: "skip", times: 1, rest: "" }],
  ])("%j", (line, want) => expect(readLabel(line)).toEqual(want));

  test.each(["Мост над рекой стоит", "Припев моей души", "Куплет за куплетом", "Конец всему", "2 раза позвал", "Бог мой"])(
    "%j это строка песни",
    (line) => expect(readLabel(line)).toBeNull(),
  );
});

const LABELED = `Песня рассвета

1 куплет:
Утро встаёт,
тает печаль

Припев (2 раза):
Радость моя Ты со мной
Радость моя Ты один

2 куплет:
Вечер укроет долины
Звёзды зажгутся вверху

Припев

Мост:
Песня летит над землёй`;

describe("текст с метками", () => {
  test("части, порядок и повторы", () => {
    const d = parseLyrics(LABELED);
    expect(d.title).toBe("Песня рассвета");
    expect(d.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse", "bridge"]);
    expect(d.order).toEqual([0, 1, 1, 2, 1, 3]);
    expect(d.parts[0]!.lines).toEqual(["Утро встаёт", "Тает печаль"]);
    expect(d.parts[3]!.label).toBe("Мост");
  });
  test("второй припев с другими словами остаётся отдельным", () => {
    const d = parseLyrics("Припев:\nСлавь Господа\nдуша моя\n\nПрипев:\nСвят Бог наш\nвовеки веков");
    expect(d.parts.length).toBe(2);
    expect(d.order).toEqual([0, 1]);
  });
  test("тот же припев, набранный заново с опечаткой, узнаётся", () => {
    const d = parseLyrics("Припев:\nСлавь Господа, душа моя\nи не забывай\n\n1 куплет:\nУтро\n\nПрипев:\nславь господа душа мая\nи не забывай!");
    expect(d.order).toEqual([0, 1, 0]);
  });
  test("пустые строки внутри части не рвут её", () => {
    const d = parseLyrics("1 куплет:\nРаз\nДва\n\nТри\nЧетыре\n\nПрипев:\nПять");
    expect(d.parts.map((p) => p.lines.length)).toEqual([4, 1]);
  });
});

describe("подписан только припев", () => {
  test("строфы между припевами становятся куплетами", () => {
    const d = parseLyrics("Раз два\nТри\n\nПрипев:\nСлавь Его\nПой Ему\n\nПять шесть\nСемь\n\nПрипев\n\nДевять\nДесять");
    expect(d.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse", "verse"]);
    expect(d.order).toEqual([0, 1, 2, 1, 3]);
  });
  test("ссылка на первый куплет находит его по номеру", () => {
    const d = parseLyrics("1 куплет:\nРаз\n\n2 куплет:\nДва\n\n1 куплет");
    expect(d.order).toEqual([0, 1, 0]);
  });
});

describe("текст без меток", () => {
  test("одиночная первая строка это название", () => {
    const d = parseLyrics("Песня рассвета\n\nРаз\nДва\n\nТри\nЧетыре");
    expect(d.title).toBe("Песня рассвета");
    expect(d.parts.length).toBe(2);
  });
  test("пустая строка после каждой строки не считается делением", () => {
    const d = parseLyrics("Раз два три\n\nЧетыре пять\n\nСлавь Его вся земля\n\nПой Ему вовек\n\nШесть семь восемь\n\nДевять десять\n\nСлавь Его вся земля\n\nПой Ему вовек");
    expect(d.parts.map((p) => p.lines.length)).toEqual([2, 2, 2]);
  });

  test("повторяющийся блок становится припевом", () => {
    const d = parseLyrics("Раз два три\nЧетыре пять\n\nСлавь Его\nВся земля\n\nШесть семь восемь\nДевять десять\n\nСлавь Его,\nвся земля!");
    expect(d.parts.map((p) => p.kind)).toEqual(["verse", "chorus", "verse"]);
    expect(d.order).toEqual([0, 1, 2, 1]);
  });
  test("сплошной текст делится по повторам", () => {
    const d = parseLyrics("Раз два три\nЧетыре пять\nСлавь Его вся земля\nПой Ему вовек\nШесть семь восемь\nДевять десять\nСлавь Его вся земля\nПой Ему вовек");
    expect(d.parts.map((p) => p.lines.length)).toEqual([2, 2, 2]);
    expect(d.order).toEqual([0, 1, 2, 1]);
  });
  test("одна строфа остаётся куплетом", () => {
    expect(parseLyrics("Раз\nДва").parts).toEqual([{ kind: "verse", lines: ["Раз", "Два"] }]);
  });
  test("пустой текст", () => expect(parseLyrics(" \n\n ")).toEqual({ parts: [], order: [] }));
});

describe("аккорды", () => {
  test("строки аккордов и аккорды в скобках убираются", () => {
    const d = parseLyrics("Куплет 1:\nAm   F      C  G/B\nСвят Господь\n  Dm7  Gsus4 | C#m\n[Am]Славим [F]Тебя\nПрипев:\nH7 Em\nАллилуйя");
    expect(d.parts.map((p) => p.lines)).toEqual([["Свят Господь", "Славим Тебя"], ["Аллилуйя"]]);
  });
  test("английская строка не принимается за аккорды", () => {
    expect(parseLyrics("A Bad Day\nAm I free").parts[0]!.lines).toEqual(["A Bad Day", "Am I free"]);
  });
});

test("повтор строки в скобках раскрывается в пометку, а не теряется", () => {
  expect(parseLyrics("Свят, свят Господь (2 раза)\nБог мой х2").parts[0]!.lines).toEqual([
    "Свят, свят Господь",
    "Свят, свят Господь",
    "Бог мой",
    "Бог мой",
  ]);
});

test("знаки повтора |: :| раскрываются", () => {
  const d = parseLyrics("|: Славь Его\nПой Ему :|\n//: Аллилуйя ://");
  expect(d.order.flatMap((i) => d.parts[i]!.lines)).toEqual(["Славь Его", "Пой Ему", "Славь Его", "Пой Ему", "Аллилуйя", "Аллилуйя"]);
});

test("черновик можно снова показать текстом и прочитать без потерь", () => {
  const d = parseLyrics(LABELED);
  const text = draftToText(d);
  expect(text).toContain("Припев");
  const again = parseLyrics(text);
  expect(again.parts).toEqual(d.parts);
  expect(again.order).toEqual(d.order);
});
