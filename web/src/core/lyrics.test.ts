import { describe, expect, test } from "vitest";
import { draftToText, parseLyrics, readLabel, splitSongs } from "./lyrics";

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

describe("куплеты с номерами, как в сборниках", () => {
  test("номер уходит со слайда, а нумерованные части становятся куплетами", () => {
    const d = parseLyrics("Песня рассвета\n\n1. Утро встаёт над горой\nСвет разливается вдаль\n\nРадость моя в Тебе\nВечная песня моя\n\n2. Вечер укроет долины\nЗвёзды зажгутся вверху\n\nРадость моя в Тебе\nВечная песня моя");
    expect(d.title).toBe("Песня рассвета");
    expect(d.parts.map((p) => [p.kind, p.lines[0]])).toEqual([["verse", "Утро встаёт над горой"], ["chorus", "Радость моя в Тебе"], ["verse", "Вечер укроет долины"]]);
    expect(d.order).toEqual([0, 1, 2, 1]);
  });
  test("номер отдельной строкой тоже номер, а не текст песни", () => {
    const d = parseLyrics("1.\nРаз два\nТри\n\n2.\nПять шесть\nСемь");
    expect(d.parts.map((p) => p.lines)).toEqual([["Раз два", "Три"], ["Пять шесть", "Семь"]]);
  });
  test("число в начале одной строки остаётся текстом", () => {
    expect(parseLyrics("12 апостолов шли\nПо пыльной дороге\n\nДвое несли\nПесню Тебе").parts[0]!.lines[0]).toBe("12 апостолов шли");
    expect(parseLyrics("1. Раз\nДва\n\nТри\nЧетыре").parts[0]!.lines[0]).toBe("1. Раз");
  });
});

test("файл .lrc: метки времени и служебные строки на слайды не попадают", () => {
  const d = parseLyrics("[ti:Песня рассвета]\n[ar:Хор]\n[length:03:20]\n[00:12.00]Утро встаёт над горой\n[00:15.30][01:15.30]Свет разливается вдаль\n\n[00:20.10] Вечер укроет долины");
  expect(d.title).toBe("Песня рассвета");
  expect(d.parts.flatMap((p) => p.lines)).toEqual(["Утро встаёт над горой", "Свет разливается вдаль", "Вечер укроет долины"]);
});

test("«й» и «ё» из двух знаков, как в тексте из PDF, становятся обычными буквами", () => {
  expect(parseLyrics("Мо\u0438\u0306 край\nПо\u0435\u0308т").parts[0]!.lines).toEqual(["Мой край", "Поёт"]);
});

describe("несколько песен в одном тексте", () => {
  const A = "Песня рассвета\n\n1 куплет\nУтро встаёт\nТает печаль\n\nПрипев\nРадость моя\nС Тобой";
  const B = "Дорога домой\n\n1 куплет\nВетер по полю\nЛистья несёт\n\nПрипев\nДом мой не здесь\nИ не вдали";
  const names = (text: string) => splitSongs(text).map((x) => parseLyrics(x).title);

  test.each([
    ["черта из дефисов", `${A}\n\n---\n\n${B}`],
    ["черта из звёздочек", `${A}\n* * *\n${B}`],
    ["разрыв страницы из Word", `${A}\f${B}`],
    ["две пустые строки", `${A}\n\n\n${B}`],
    ["ничего, но снова начался первый куплет", `${A}\n\n${B}`],
    ["слово «Песня» с номером", `Песня 1\n${A}\n\nПесня 2\n${B}`],
  ])("разделяет: %s", (_, text) => expect(names(text)).toEqual(["Песня рассвета", "Дорога домой"]));

  test("каждая песня разбирается так же, как отдельная", () => {
    const [a, b] = splitSongs(`${A}\n\n\n${B}`);
    expect(parseLyrics(a!)).toEqual(parseLyrics(A));
    expect(parseLyrics(b!)).toEqual(parseLyrics(B));
  });
  test("название, отделённое двумя пустыми строками, остаётся при своей песне", () => {
    expect(names(`Песня рассвета\n\n\nРаз два\nТри\n\nПять\nШесть\n\n\nДорога домой\n\n\nСемь\nВосемь\n\nДевять\nДесять`)).toEqual(["Песня рассвета", "Дорога домой"]);
  });
  test("одна песня остаётся одной", () => {
    expect(splitSongs(A)).toEqual([A]);
    expect(splitSongs("Раз\nДва\n\nТри\nЧетыре\n\nПять")).toHaveLength(1);
    expect(splitSongs("Раз\n\n\nДва\n\n\nТри")).toHaveLength(1); // пустых строк везде поровну: так устроен весь текст
    expect(splitSongs(`${A}\n\n2 куплет\nВечер\nНочь\n\nПрипев\n\n1 куплет`)).toHaveLength(1); // повтор первого куплета, а не новая песня
    expect(splitSongs("  \n\n ")).toEqual([]);
  });
});
