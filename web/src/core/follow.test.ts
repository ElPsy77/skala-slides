import { describe, expect, test } from "vitest";
import anthem from "./fixtures/kk_anthem_words.json";
import { follow } from "./follow";
import { sameLetters } from "./text";
import type { Word } from "./types";

const V1 = ["Утро встаёт над спящей горой", "Свет разливается тихо вдаль"];
const C = ["Радость моя навеки в Тебе", "Сердце моё опять поёт", "Ты на моей стороне всегда"];
const V2 = ["Вечер укроет долины внизу", "Звёзды зажгутся опять вверху"];

const words = (line: string) => line.split(/\s+/).map(sameLetters).filter(Boolean);
/** Части текста, их порядок и то, что спели. Возвращает спетые строки: «часть.строка». */
function sung(parts: string[][], order: number[], heard: string[]) {
  const names = parts.flatMap((p, i) => p.map((_, k) => `${i}.${k}`));
  return follow(parts.map((p) => p.map(words)), order, words(heard.join(" "))).map((v) => names[v.line]);
}
const all = (i: number, lines: string[]) => lines.map((_, k) => `${i}.${k}`);

describe("какие строки поют и в каком порядке", () => {
  test("как в тексте", () => {
    expect(sung([V1, C, V2], [0, 1, 2, 1], [...V1, ...C, ...V2, ...C])).toEqual([...all(0, V1), ...all(1, C), ...all(2, V2), ...all(1, C)]);
  });
  test("припев спели дважды подряд, а в тексте он один раз", () => {
    expect(sung([V1, C, V2], [0, 1, 2, 1], [...V1, ...C, ...C, ...V2, ...C])).toEqual([...all(0, V1), ...all(1, C), ...all(1, C), ...all(2, V2), ...all(1, C)]);
  });
  test("в тексте сначала все куплеты, а поют с припевом между ними", () => {
    expect(sung([V1, V2, C], [0, 1, 2], [...V1, ...C, ...V2, ...C])).toEqual([...all(0, V1), ...all(2, C), ...all(1, V2), ...all(2, C)]);
  });
  test("запись начинается с припева, а второй куплет пропущен", () => {
    expect(sung([V1, C, V2], [0, 1, 2, 1], [...C, ...V1, ...C])).toEqual([...all(1, C), ...all(0, V1), ...all(1, C)]);
  });
  test("последнюю строку припева повторили ещё два раза", () => {
    expect(sung([V1, C], [0, 1], [...V1, ...C, C[2]!, C[2]!])).toEqual([...all(0, V1), ...all(1, C), "1.2", "1.2"]);
  });
  test("посторонние слова между строками ведут не дальше, а мимо", () => {
    expect(sung([V1, C], [0, 1], [V1[0]!, "давайте споём вместе громче", V1[1]!, ...C])).toEqual([...all(0, V1), ...all(1, C)]);
  });
  test("текста или записи нет", () => {
    expect(follow([], [], ["слово"])).toEqual([]);
    expect(follow([[["слово"]]], [0], [])).toEqual([]);
  });
});

test("у каждого слова строки видно, что услышано на его месте", () => {
  const [v] = follow([[words("Твоя любовь сильна во мне")]], [0], words("Твоя любовь велика во мне всегда"));
  expect(v!.pairs).toEqual([
    { mine: 0, heard: 0 }, { mine: 1, heard: 1 }, { mine: 2, heard: 2 }, { mine: 3, heard: 3 }, { mine: 4, heard: 4 }, { mine: null, heard: 5 },
  ]);
  const [w] = follow([[words("Твоя любовь сильна во мне")]], [0], words("Твоя сильна во мне"));
  expect(w!.pairs[1]).toEqual({ mine: 1, heard: null });
});

test("настоящая запись: гимн поют куплет, припев, куплет и ещё два припева", () => {
  const text = [
    ["Алтын күн аспаны, алтын дән даласы,", "Ерліктің дастаны, еліме қарашы!", "Ежелден ер деген, даңқымыз шықты ғой.", "Намысын бермеген, қазағым мықты ғой!"],
    ["Менің елім, менің елім,", "Гүлің болып егілемін,", "Жырың болып төгілемін, елім!", "Туған жерім менің Қазақстаным!"],
    ["Ұрпаққа жол ашқан, кең байтақ жерім бар.", "Бірлігі жарасқан, тәуелсіз елім бар.", "Қарсы алған уақытты мәңгілік досындай.", "Біздің ел бақытты, біздің ел осындай!"],
  ];
  const heard = (anthem as Word[]).map((w) => w.w);
  expect(sung(text, [0, 1, 2, 1], heard)).toEqual([...all(0, text[0]!), ...all(1, text[1]!), ...all(2, text[2]!), ...all(1, text[1]!), ...all(1, text[1]!)]);
});

test("длинная песня проходится за доли секунды", () => {
  const parts = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, k) => words(`часть${i} строка${k} слово одно и другое слово тоже`)));
  const order = [0, 1, 2, 1, 3, 1, 4, 1, 5, 1, 6, 1, 7, 1];
  const heard = order.flatMap((i) => parts[i]!.flat());
  const started = performance.now();
  expect(follow(parts, order, heard).length).toBe(order.length * 8);
  expect(performance.now() - started).toBeLessThan(1500);
});
