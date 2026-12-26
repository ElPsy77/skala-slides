import { expect, test } from "vitest";
import { freeTitle, titleFromFile } from "./names";

test("название песни из имени файла", () => {
  expect(titleFromFile("03. Группа - Свят наш Бог (Official Video).mp3")).toBe("Свят наш Бог");
  expect(titleFromFile("Свят_наш_Бог.wav")).toBe("Свят наш Бог");
  expect(titleFromFile("01 - Я верю.m4a")).toBe("Я верю");
  expect(titleFromFile("Группа — Светлое утро [Live] (минус).ogg")).toBe("Светлое утро");
  expect(titleFromFile("10000 шагов.mp3")).toBe("10000 шагов");
  expect(titleFromFile("Группа - Песня (Псалом 22).mp3")).toBe("Песня (Псалом 22)");
});
test("из бессмысленного имени названия не берём", () => {
  for (const name of ["AUD-20241203-WA0004.mp3", "audio.wav", "Запись 12.m4a", "Новая запись.m4a", "track01.mp3", "2024-12-03 10-22-11.mp3", "a1b2c3d4e5f60718.mp3", "voice_message.ogg"]) expect(titleFromFile(name), name).toBe("");
});
test("второй презентации с тем же именем нужен номер", () => {
  const taken = ["Прославление 27 декабря", "Прославление 27 декабря (2)", "Другая"];
  expect(freeTitle("Новая", taken)).toBe("Новая");
  expect(freeTitle("Прославление 27 декабря", taken)).toBe("Прославление 27 декабря (3)");
});
