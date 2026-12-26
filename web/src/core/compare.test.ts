import { expect, test } from "vitest";
import { onlyHere } from "./compare";
import { parseLyrics } from "./lyrics";
import { newProject, songFromDraft } from "./project";

const make = (text: string) => {
  const p = newProject();
  p.songs.push(songFromDraft(parseLyrics(`1 куплет:\n${text}`), p));
  return p;
};
test("строки, которых нет в другой версии", () => {
  const [a, b] = [make("Утро встаёт\nСвет вдаль\nПесня моя"), make("Утро встаёт\nСвет разливается вдаль")];
  expect(onlyHere(a, b)).toEqual(["Свет вдаль", "Песня моя"]);
  expect(onlyHere(b, a)).toEqual(["Свет разливается вдаль"]);
  expect(onlyHere(a, a)).toEqual([]);
});
