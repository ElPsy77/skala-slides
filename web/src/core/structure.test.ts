import { describe, expect, test } from "vitest";
import { classify, findStructure, sameBlock } from "./structure";

const show = (lines: string[], gaps?: number[]) => findStructure(lines, gaps).map((s) => `${s.kind}:${s.from}-${s.to}`);

const V1 = ["Утро встаёт над спящей горой", "Свет разливается тихо вдаль", "Ты говоришь как прежде со мной", "Тает под солнцем моя печаль"];
const V2 = ["Вечер укроет долины внизу", "Звёзды зажгутся опять вверху", "Имя Твоё я с собой несу", "Песню пою в тишине ночной"];
const C = ["Радость моя навеки в Тебе", "Сердце моё опять поёт", "Ты на моей стороне всегда", "Крепкая под ногами скала"];
const B = ["Песня летит над землёй", "Песня летит до небес"];

describe("поиск частей по повторам", () => {
  test("куплет, припев, куплет, припев", () => {
    expect(show([...V1, ...C, ...V2, ...C])).toEqual(["verse:0-4", "chorus:4-8", "verse:8-12", "chorus:12-16"]);
  });
  test("строки повтора разбиты иначе и слово услышано неверно", () => {
    const again = ["Радость моя навеки", "в Тебе сердце моё опять поёт", "Ты на моей стороне всегда крепкая", "Под ногами скола"];
    expect(show([...V1, ...C, ...V2, ...again])).toEqual(["verse:0-4", "chorus:4-8", "verse:8-12", "chorus:12-16"]);
  });
  test("бридж поют несколько раз подряд", () => {
    expect(show([...V1, ...C, ...V2, ...C, ...B, ...B, ...B, ...C])).toEqual([
      "verse:0-4", "chorus:4-8", "verse:8-12", "chorus:12-16", "bridge:16-18", "bridge:18-20", "bridge:20-22", "chorus:22-26",
    ]);
  });
  test("предприпев стоит перед каждым припевом", () => {
    const P = ["И я подниму глаза", "И громко скажу"];
    expect(show([...V1, ...P, ...C, ...V2, ...P, ...C, ...C])).toEqual([
      "verse:0-4", "prechorus:4-6", "chorus:6-10", "verse:10-14", "prechorus:14-16", "chorus:16-20", "chorus:20-24",
    ]);
  });
  test("без повторов куплеты делятся по долгим паузам", () => {
    const gaps = [0, 0.4, 0.5, 0.4, 9, 0.6, 0.4, 0.5];
    expect(show([...V1, ...V2], gaps)).toEqual(["verse:0-4", "verse:4-8"]);
    expect(show([...V1, ...V2])).toEqual(["verse:0-8"]);
  });
  test("повтор до первого припева не бридж, а часть куплета", () => {
    const H = ["Ветер по полю листья несёт", "Завтра дорога нас позовёт"];
    const kinds = findStructure([...V1, ...H, ...H, ...V2, ...C, ...C, ...C]).map((s) => s.kind);
    expect(kinds).toEqual(["verse", "verse", "verse", "verse", "chorus", "chorus", "chorus"]);
  });
  test("одна отличающаяся строка остаётся в своём припеве", () => {
    expect(show([...V1, ...C, ...V2, ...C.slice(0, 3), "Пойте Богу все народы"])).toEqual(["verse:0-4", "chorus:4-8", "verse:8-12", "chorus:12-16"]);
  });
  test("строка с названием звучит чаще припева, но припев остаётся целым", () => {
    const title = "Утро поёт о Тебе вновь";
    const T = [title, "Вместе со мною спойте, утро поёт о Тебе вновь", "Слышат долины и холмы", title];
    const coda = [title, title, title, title, "Утро поёт", "О Тебе вновь"]; // последний раз строка разбилась на две
    expect(show([...V1, ...T, ...V2, ...T, ...T, ...coda]).slice(0, 5)).toEqual([
      "verse:0-4", "chorus:4-8", "verse:8-12", "chorus:12-16", "chorus:16-20",
    ]);
  });
  test("пусто", () => expect(findStructure([])).toEqual([]));
});

test("роли частей по порядку исполнения", () => {
  const kinds = (order: number[]) => [...new Set(order)].map((g) => classify(order).get(g));
  expect(kinds([0, 1, 2, 1])).toEqual(["verse", "chorus", "verse"]);
  expect(kinds([0, 1, 2, 1, 0])).toEqual(["verse", "chorus", "verse"]);
  expect(kinds([0, 1, 2, 3])).toEqual(["verse", "verse", "verse", "verse"]);
  expect(kinds([0, 1, 1])).toEqual(["verse", "chorus"]);
});

test("одинаковые части с одной другой строкой не сливаются", () => {
  expect(sameBlock(C, C.map((l) => l.toLowerCase()))).toBe(true);
  expect(sameBlock(C, [...C.slice(0, 3), "Пойте Богу все народы"])).toBe(false);
  expect(sameBlock(C, C.slice(0, 2))).toBe(false);
});
