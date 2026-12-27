import { produce } from "immer";
import { beforeEach, describe, expect, test } from "vitest";
import old from "./fixtures/project-1.2.1.json";
import { readProject121 } from "./fixtures/read121";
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

describe("несколько песен", () => {
  const titles = () => p.songs.map(ops.songTitle);
  beforeEach(() => {
    edit((d) => {
      for (const t of ["Вторая\n\nРаз\n\nДва", "Третья\n\nТри\n\nЧетыре"]) d.songs.push(ops.songFromDraft(parseLyrics(t), d));
    });
  });
  test("порядок песен меняется, тексты остаются при своих песнях", () => {
    edit((d) => ops.moveSong(d, 2, 0));
    expect(titles()).toEqual(["Третья", "Песня рассвета", "Вторая"]);
    expect(lyrics().map((s) => `${s.songTitle}: ${s.lines[0]}`).filter((_, i, all) => all[i]!.split(":")[0] !== all[i - 1]?.split(":")[0])).toEqual(["Третья: Три", "Песня рассвета: Утро встаёт над горой", "Вторая: Раз"]);
  });
  test("удаление одной песни не трогает остальные", () => {
    const [first, , third] = structuredClone(p.songs);
    edit((d) => ops.deleteSong(d, d.songs[1]!.id));
    expect(p.songs).toEqual([first, third]);
  });
  test("копия песни встаёт следом и живёт сама", () => {
    const id = song().id;
    edit((d) => void (d.songs[0]!.parts[1]!.slides[0]!.style = { size: 90 }));
    edit((d) => void ops.duplicateSong(d, id));
    expect(titles()).toEqual(["Песня рассвета", "Песня рассвета", "Вторая", "Третья"]);
    const text = (x: Song) => x.parts.map((q) => [q.kind, q.slides.map((s) => [s.lines, s.style])]);
    expect(text(p.songs[1]!)).toEqual(text(p.songs[0]!));
    expect(p.songs[1]!.order.map((o) => p.songs[1]!.parts.findIndex((q) => q.id === o.part))).toEqual(p.songs[0]!.order.map((o) => p.songs[0]!.parts.findIndex((q) => q.id === o.part)));
    const keys = ops.flatten(p).map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
    edit((d) => ops.setLines(d, { song: d.songs[1]!.id, part: d.songs[1]!.parts[0]!.id, slide: d.songs[1]!.parts[0]!.slides[0]!.id }, ["Только в копии"]));
    expect(p.songs[0]!.parts[0]!.slides[0]!.lines[0]).toBe("Утро встаёт над горой");
  });
  test("новая песня встаёт между существующими", () => {
    const fresh = ops.songFromDraft(parseLyrics("Новая\n\nПять\n\nШесть"), p);
    edit((d) => ops.insertSongs(d, [fresh], d.songs[0]!.id));
    expect(titles()).toEqual(["Песня рассвета", "Новая", "Вторая", "Третья"]);
    edit((d) => ops.insertSongs(d, [ops.songFromDraft(parseLyrics("Последняя\n\nСемь\n\nВосемь"), d)], null));
    expect(titles().at(-1)).toBe("Последняя");
  });
  test("свой вид песни виден на всех её слайдах, а вид слайда важнее", () => {
    edit((d) => {
      ops.setSongStyle(d, d.songs[1]!.id, { size: 90, color: "#FFFFFF" });
      d.songs[1]!.parts[0]!.slides[0]!.style = { size: 110 };
    });
    expect(lyrics().filter((s) => s.songIndex === 1).map((s) => s.style)).toEqual([{ size: 110, color: "#FFFFFF" }, { size: 90, color: "#FFFFFF" }]);
    expect(lyrics().filter((s) => s.songIndex !== 1).every((s) => !s.style)).toBe(true);
    edit((d) => ops.setSongStyle(d, d.songs[1]!.id, null));
    expect(p.songs[1]).not.toHaveProperty("style");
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
  const texts = (x: Project) => ops.flatten(x).map((s) => (s.type === "logo" ? "логотип" : [s.songTitle, s.note, ...s.lines].join(" / ")));

  test("файл версии 1.2.1 открывается со всем текстом, порядком и оформлением", () => {
    const x = ops.readProject(old);
    expect(x.songs.map((s) => [s.title, s.parts.length, s.order.length])).toEqual([["Песня рассвета", 4, 5], ["Дорога домой", 3, 4]]);
    expect(texts(x)).toEqual(texts(readProject121(old)));
    expect(JSON.parse(JSON.stringify(x))).toEqual(JSON.parse(JSON.stringify(readProject121(old)))); // новых полей у старой песни не появляется
    expect(x.style.background.kind).toBe("sunset");
    expect(x.songs.flatMap((s) => s.parts.flatMap((q) => q.slides.flatMap((d) => d.style ?? [])))).toEqual([{ size: 96 }]);
  });
  test("файл новой версии открывается в 1.2.1 со всем текстом: на неё можно вернуться", () => {
    edit((d) => {
      d.songs[0]!.check = { text: "given", settled: ["стороне~стране"], open: 2 };
      ops.setSongStyle(d, d.songs[0]!.id, { size: 90, uppercase: true });
      d.songs.push(ops.songFromDraft(parseLyrics("Вторая\n\nРаз\nДва\n\nТри"), d, { words: [{ w: "Раз", s: 1, e: 2, p: 0.9 }] }));
    });
    const saved = JSON.parse(JSON.stringify(p));
    expect(texts(readProject121(saved))).toEqual(texts(p));
    expect(readProject121(saved).songs[1]!.words).toHaveLength(1);
    // Там правят и сохраняют, потом снова обновляются: ничего, кроме отметок о сверке и вида песни, не пропало.
    const back = ops.readProject(JSON.parse(JSON.stringify(readProject121(saved))));
    expect(texts(back)).toEqual(texts(p));
  });
  test("источник текста, сверка и вид песни сохраняются, испорченные не мешают", () => {
    edit((d) => {
      d.songs[0]!.check = { text: "given", settled: ["а~б"], open: 3 };
      d.songs[0]!.style = { font: "Oswald", color: "#FFFFFF" };
    });
    expect(ops.readProject(JSON.parse(JSON.stringify(p)))).toEqual(JSON.parse(JSON.stringify(p)));
    const broken = JSON.parse(JSON.stringify(p));
    Object.assign(broken.songs[0], { check: { text: "чей-то", settled: 5 }, style: { size: "огромный", чужое: 1 } });
    expect(ops.readProject(broken).songs[0]).not.toHaveProperty("check");
    expect(ops.readProject(broken).songs[0]!.style).toEqual({ size: 76 });
    Object.assign(broken.songs[0], { check: { text: "heard", settled: ["а", 7], open: -4 }, style: [] });
    expect(ops.readProject(broken).songs[0]).toMatchObject({ check: { text: "heard", settled: ["а"], open: 0 } });
    expect(ops.readProject(broken).songs[0]).not.toHaveProperty("style");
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
