import { describe, expect, test } from "vitest";
import { capitalizeHoly, decodeText, hasKazakh, normalize, sameLetters, similarity, tidyLine } from "./text";

describe("чистка строки", () => {
  test.each([
    ["  люблю   тебя , ", "Люблю тебя"],
    ["и до самого утра.", "И до самого утра"],
    ["слава, слава!", "Слава, слава!"],
    ["кто Ты?", "Кто Ты?"],
    ["и вот...", "И вот…"],
    ['и снова скажет "привет"', "И снова скажет «привет»"],
    ["- он мой спаситель", "— Он мой спаситель"],
    ["Он - мой Спаситель", "Он — мой Спаситель"],
    ["кто-то рядом", "Кто-то рядом"],
    ["«свят» поём:", "«Свят» поём"],
    ["(аллилуйя)", "(Аллилуйя)"],
    ["елім ,менің", "Елім, менің"],
    ["", ""],
  ])("%j → %j", (a, b) => expect(tidyLine(a)).toBe(b));
});

describe("сравнение строк", () => {
  test("не замечает регистр, знаки и букву ё", () => {
    expect(normalize("Моё — Сердце, поёт!")).toBe("мое сердце поет");
  });
  test("похожие строки близки, разные далеки", () => {
    expect(similarity("Славь Его, душа моя", "славь его душа моя")).toBe(1);
    expect(similarity("Гүлің болып егілемін", "гүлің болып егілемі")).toBeGreaterThan(0.85);
    expect(similarity("Гүлің болып егілемін", "жырың болып төгілемін")).toBeLessThan(0.75);
    expect(similarity("Славь Его", "Я пойду за Тобой")).toBeLessThan(0.4);
  });
});

describe("слово для сверки с записью", () => {
  test.each([
    ["Сердце,", "сердце"],
    ["моё", "мое"],
    ["don’t", "dont"],
    ["don't", "dont"],
    ["кое-где", "коегде"],
    ["«Аллилуйя!»", "аллилуйя"],
    ["—", ""],
    ["мой", "мой"], // «й» из двух знаков, как в тексте из PDF
  ])("%j → %j", (a, b) => expect(sameLetters(a)).toBe(b));
  test("латинские двойники в казахском слове ошибкой не считаются", () => {
    expect(sameLetters("менiң")).toBe(sameLetters("менің")); // i латинская
    expect(sameLetters("əлем")).toBe(sameLetters("әлем")); // ə из латиницы
    expect(sameLetters("CEPДЦE")).toBe("сердце");
    expect(sameLetters("heart")).toBe("heart");
  });
  test("казахская и русская буквы остаются разными: это уже ошибка в тексте", () => {
    expect(sameLetters("Құдай")).not.toBe(sameLetters("Кудай"));
  });
});

describe("обращения к Богу с большой буквы", () => {
  test("русский", () => {
    expect(capitalizeHoly("я люблю тебя, ты мой бог, в твоих руках")).toEqual({
      text: "я люблю Тебя, Ты мой Бог, в Твоих руках",
      changes: 4,
    });
    expect(capitalizeHoly("иисус христос, святой дух, господа славим").text).toBe("Иисус Христос, Святой Дух, Господа славим");
  });
  test("казахский", () => {
    expect(capitalizeHoly("сенің атың құдай, сені сүйемін").text).toBe("Сенің атың Құдай, Сені сүйемін");
  });
  test("не трогает похожие слова и заглавные строки", () => {
    expect(capitalizeHoly("тыква, богатый, сенім, ТЫ МОЙ БОГ")).toEqual({ text: "тыква, богатый, сенім, ТЫ МОЙ БОГ", changes: 0 });
  });
});

describe("текстовый файл", () => {
  test("кодировка определяется сама", () => {
    const utf8 = new TextEncoder().encode("Ты верен — Құдай");
    expect(decodeText(utf8)).toBe("Ты верен — Құдай");
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...utf8]))).toBe("Ты верен — Құдай");
    // «Песня» в windows-1251, как сохранял старый Блокнот
    expect(decodeText(new Uint8Array([0xcf, 0xe5, 0xf1, 0xed, 0xff]))).toBe("Песня");
    // «Ты» в UTF-16
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x22, 0x04, 0x4b, 0x04]))).toBe("Ты");
  });
});

test("казахский текст узнаётся по своим буквам", () => {
  expect(hasKazakh("Менің елім")).toBe(true);
  expect(hasKazakh("ҚАЗАҚСТАНЫМ")).toBe(true);
  expect(hasKazakh("Радость моя с Тобой")).toBe(false);
});
