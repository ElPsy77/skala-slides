import { describe, expect, test } from "vitest";
import { breakLongLine, splitLines } from "./split";

const n = (k: number) => Array.from({ length: k }, (_, i) => `строка ${i + 1}`);

describe("строки по слайдам", () => {
  test.each([
    [0, 4, []],
    [1, 4, [1]],
    [4, 4, [4]],
    [5, 4, [3, 2]],
    [6, 4, [3, 3]],
    [7, 4, [4, 3]],
    [8, 4, [4, 4]],
    [9, 4, [3, 3, 3]],
    [10, 4, [4, 3, 3]],
    [5, 2, [2, 2, 1]],
    [4, 3, [2, 2]],
    [3, 1, [1, 1, 1]],
  ])("%i строк по %i", (total, max, sizes) => {
    const out = splitLines(n(total), max);
    expect(out.map((s) => s.length)).toEqual(sizes);
    expect(out.flat()).toEqual(n(total));
  });
});

describe("слишком длинная строка", () => {
  test("рвётся по смыслу, около середины", () => {
    expect(breakLongLine("Утро встаёт над спящей горой, свет разливается вдаль", 40)).toEqual([
      "Утро встаёт над спящей горой,",
      "свет разливается вдаль",
    ]);
  });
  test("не оставляет предлог в конце", () => {
    const out = breakLongLine("Я понесу эту песню с собой в самое сердце гор", 30);
    expect(out.length).toBe(2);
    expect(out[0]).not.toMatch(/ (в|о|и|на)$/);
  });
  test("короткую не трогает, одно длинное слово оставляет целым", () => {
    expect(breakLongLine("Свят Господь", 40)).toEqual(["Свят Господь"]);
    expect(breakLongLine("Аааааааааааааааааа", 10)).toEqual(["Аааааааааааааааааа"]);
  });
  test("слово длиннее строки делится только по дефисам", () => {
    expect(breakLongLine("ла-ла-ла-ла-ла-ла", 8)).toEqual(["ла-ла-", "ла-ла-", "ла-ла"]);
    expect(breakLongLine("Где-нибудь когда-нибудь", 14)).toEqual(["Где-нибудь", "когда-нибудь"]);
    const out = breakLongLine("О аллилуйя-аллилуйя-аллилуйя Тебе", 20);
    expect(Math.max(...out.map((s) => s.length))).toBeLessThanOrEqual(20);
    expect(out.join("|").replace(/-\|/g, "-").replace(/\|/g, " ")).toBe("О аллилуйя-аллилуйя-аллилуйя Тебе");
  });
  test("очень длинная делится на несколько", () => {
    const text = "и я понесу эту песню туда где встаёт рассвет через горы и долины через море и пустыню до самого дома";
    const out = breakLongLine(text, 34);
    expect(out.join(" ")).toBe(text);
    expect(Math.max(...out.map((s) => s.length))).toBeLessThanOrEqual(34);
  });
});
