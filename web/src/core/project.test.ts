import { produce } from "immer";
import { beforeEach, describe, expect, test } from "vitest";
import { parseLyrics } from "./lyrics";
import * as ops from "./project";
import type { Project, Song } from "./types";

const TEXT = `Песня рассвета

1 куплет:
Утро встаёт над горой
Свет разливается вдаль
Ты говоришь со мной
Тает моя печаль
Новый начинается день
Песню Тебе пою

Припев:
Радость моя Ты со мной
Радость моя Ты один

2 куплет:
Вечер укроет долины
Звёзды зажгутся вверху

Припев

Припев`;

let p: Project;
const song = (x: Project = p, i = 0): Song => x.songs[i]!;
const edit = (f: (d: Project) => void) => (p = produce(p, f));
const lyrics = (x: Project = p) => ops.flatten(x).filter((s) => s.type === "lyrics");
const at = (i: number) => {
  const s = lyrics()[i]!;
  return { song: s.songId, part: s.partId, slide: s.slideId };
};

beforeEach(() => {
  p = ops.newProject("Воскресенье");
  edit((d) => void d.songs.push(ops.songFromDraft(parseLyrics(TEXT), d)));
});

describe("из текста в слайды", () => {
  test("как в образце: логотип, песня, логотип", () => {
    const deck = ops.flatten(p);
    expect(deck.map((s) => s.type)).toEqual(["logo", ...Array(6).fill("lyrics"), "logo"]);
    expect(lyrics().map((s) => s.note)).toEqual(["1 куплет 1/2", "1 куплет 2/2", "Припев", "2 куплет", "Припев", "Припев"]);
    expect(lyrics().map((s) => s.lines.length)).toEqual([3, 3, 2, 2, 2, 2]);
    expect(lyrics()[2]).toMatchObject({ numberInSong: 3, slidesInSong: 6, repeat: 1, repeats: 3 });
    expect(new Set(deck.map((s) => s.key)).size).toBe(deck.length);
  });
  test("между двумя песнями один логотип, выключенный пропадает", () => {
    edit((d) => void d.songs.push(ops.songFromDraft(parseLyrics("Свят"), d)));
    expect(ops.flatten(p).filter((s) => s.type === "logo").length).toBe(3);
    edit((d) => void (d.logo.between = false));
    expect(ops.flatten(p).filter((s) => s.type === "logo").length).toBe(2);
  });
  test("стиль по умолчанию взят из образца", () => {
    expect(p.style).toMatchObject({ font: "Arial", size: 76, bold: true, color: "#F5F1E8", align: "center", background: { kind: "rock" } });
    expect(p.transition.kind).toBe("none");
  });
});

describe("правка слайдов", () => {
  test("правка припева меняет все повторы", () => {
    edit((d) => ops.setLines(d, at(2), ["Новый припев"]));
    expect(lyrics().filter((s) => s.lines[0] === "Новый припев").length).toBe(3);
  });
  test("отвязанный повтор живёт сам", () => {
    const occ = lyrics()[4]!.occId;
    edit((d) => void ops.detach(d, song().id, occ));
    edit((d) => ops.setLines(d, at(4), ["Только здесь"]));
    expect(lyrics().map((s) => s.lines[0]).filter((l) => l === "Только здесь").length).toBe(1);
    expect(lyrics().map((s) => s.note).slice(2)).toEqual(["1 припев", "2 куплет", "2 припев", "1 припев"]);
  });
  test("разделение по курсору и обратное слияние", () => {
    const before = lyrics().map((s) => s.lines);
    edit((d) => void ops.splitSlide(d, at(0), 1, 0));
    expect(lyrics().slice(0, 2).map((s) => s.lines)).toEqual([["Утро встаёт над горой"], ["Свет разливается вдаль", "Ты говоришь со мной"]]);
    expect(song().parts[0]!.manual).toBe(true);
    edit((d) => void ops.mergeWithNext(d, at(0)));
    expect(lyrics().map((s) => s.lines)).toEqual(before);
  });
  test("разделение посреди строки режет строку", () => {
    edit((d) => void ops.splitSlide(d, at(2), 0, "Радость моя".length));
    expect(lyrics().slice(2, 4).map((s) => s.lines)).toEqual([["Радость моя"], ["Ты со мной", "Радость моя Ты один"]]);
  });
  test("удаление последнего слайда части убирает все её повторы", () => {
    edit((d) => ops.deleteSlide(d, at(2)));
    expect(lyrics().map((s) => s.note)).toEqual(["1 куплет 1/2", "1 куплет 2/2", "2 куплет"]);
    expect(song().parts.length).toBe(2);
  });
  test("новый пустой слайд после текущего", () => {
    let id = "";
    edit((d) => void (id = ops.addSlideAfter(d, at(0))));
    expect(lyrics()[1]).toMatchObject({ slideId: id, lines: [""] });
  });
  test("перестановка внутри части и в другую часть", () => {
    edit((d) => ops.moveSlide(d, at(0), { part: at(0).part, index: 1 }));
    expect(lyrics()[0]!.lines[0]).toBe("Тает моя печаль");
    edit((d) => ops.moveSlide(d, at(0), { part: at(3).part, index: 0 }));
    expect(lyrics().map((s) => s.note)).toEqual(["1 куплет", "Припев", "2 куплет 1/2", "2 куплет 2/2", "Припев", "Припев"]);
  });
});

describe("части", () => {
  test("перестановка, повтор, удаление", () => {
    const s = song().id;
    edit((d) => ops.movePart(d, s, 1, 0));
    expect(lyrics()[0]!.note).toBe("Припев");
    edit((d) => void ops.repeatPart(d, s, song().order[0]!.id));
    expect(lyrics().slice(0, 2).map((x) => x.note)).toEqual(["Припев", "Припев"]);
    edit((d) => ops.deletePart(d, s, song().order[0]!.id));
    edit((d) => ops.deletePart(d, s, song().order[0]!.id));
    expect(lyrics()[0]!.note).toBe("1 куплет 1/2");
    expect(song().parts.some((x) => x.kind === "chorus")).toBe(true);
  });
  test("куплеты нумеруются по порядку в песне, а не по времени создания", () => {
    edit((d) => void ops.addPart(d, song().id, song().order[0]!.id));
    expect(lyrics().map((x) => x.name)).toEqual(["1 куплет", "1 куплет", "2 куплет", "Припев", "3 куплет", "Припев", "Припев"]);
  });
  test("после удаления последнего места часть исчезает", () => {
    for (let i = 0; i < 3; i++) edit((d) => ops.deletePart(d, song().id, song().order.find((o) => o.part === song().parts.find((x) => x.kind === "chorus")!.id)!.id));
    expect(song().parts.map((x) => x.kind)).toEqual(["verse", "verse"]);
  });
});

describe("число строк на слайде", () => {
  test("пересобирает части, но не тронутые руками", () => {
    edit((d) => void ops.splitSlide(d, at(2), 1, 0));
    edit((d) => ops.reflow(d, 2));
    expect(song().parts.map((x) => x.slides.map((s) => s.lines.length))).toEqual([[2, 2, 2], [1, 1], [2]]);
  });
  test("при сборке заново слайды сохраняют свой вид", () => {
    edit((d) => void (d.songs[0]!.parts[0]!.slides[0]!.style = { size: 90 }));
    edit((d) => ops.reflow(d, 6));
    expect(song().parts[0]!.slides).toHaveLength(1);
    expect(song().parts[0]!.slides[0]!.style).toEqual({ size: 90 });
  });
});

describe("чужие и старые данные", () => {
  test("недостающее дополняется, мусор отбрасывается", () => {
    const x = ops.readProject({
      format: "skala-slides", title: "Старая", style: { size: 9999, color: "red; background: url(x)", font: 5, background: { kind: "нет" } },
      songs: [{ title: "Песня", parts: [{ kind: "что-то", slides: [{ lines: ["Раз", 7] }] }], order: [] }, "мусор"], linesPerSlide: 99,
    });
    expect(x.style.size).toBeLessThanOrEqual(200);
    expect(x.style.color).toBe("#F5F1E8");
    expect(x.style.font).toBe("Arial");
    expect(x.style.background.kind).toBe("rock");
    expect(x.linesPerSlide).toBeLessThanOrEqual(8);
    expect(x.songs).toHaveLength(1);
    expect(lyrics(x).map((s) => s.lines)).toEqual([["Раз"]]);
  });
  test("свой проект проходит без изменений", () => {
    expect(ops.readProject(JSON.parse(JSON.stringify(p)))).toEqual(JSON.parse(JSON.stringify(p)));
  });
});

test("безымянная песня зовётся первой строкой, без знака на конце", () => {
  const p = ops.newProject();
  p.songs.push(ops.songFromDraft(parseLyrics("Ветер уносит печаль,\nЧто накопилась за день"), p));
  p.songs[0]!.parts[0]!.slides[0]!.lines[0] = "Ветер уносит печаль,";
  expect(ops.songTitle(p.songs[0]!)).toBe("Ветер уносит печаль");
});

test("текст при открытии не обрезается, сколько бы его ни было", () => {
  const p = ops.newProject();
  p.songs.push(ops.songFromDraft(parseLyrics("1 куплет:\nраз"), p));
  const lines = [...Array.from({ length: 200 }, (_, i) => `строка ${i}`), "слово ".repeat(900).trim()];
  p.songs[0]!.parts[0]!.slides[0]!.lines = lines;
  expect(ops.readProject(JSON.parse(JSON.stringify(p))).songs[0]!.parts[0]!.slides[0]!.lines).toEqual(lines);
});
