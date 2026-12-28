// @vitest-environment jsdom
import { produce } from "immer";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseLyrics } from "../core/lyrics";
import { flatten, newProject, readProject, songFromDraft, songTitle } from "../core/project";
import { voice } from "../core/voice.testing";
import { api, ApiError } from "../state/api";
import { useEditor } from "../state/editor";
import { useSet } from "../state/set";
import { AddSong } from "./AddSong";
import { TextPanel } from "./TextPanel";

vi.mock("../state/fonts", () => ({ measure: (t: string) => t.length * 40, cssFamily: (f: string) => f, useFonts: () => 0 }));
vi.mock("../state/player", () => ({ usePlayer: () => null, useHeard: (_p: unknown, _f: unknown, otherwise: unknown) => otherwise }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const TEXT = "1 куплет\nУтро встаёт над спящей горой\nСвет разливается тихо вдаль\n\nПрипев\nРадость моя навеки в Тебе\nСердце моё опять поёт\nТы на моей стороне всегда\n\n2 куплет\nВечер укроет долины внизу\nЗвёзды зажгутся опять вверху\n\nПрипев";
const C = "радость моя навеки в Тебе [1] сердце моё опять поёт [1] Ты на моей стороне всегда [2]";
const SUNG = `утро встаёт над спящей горой [1] свет разливается тихо вдаль [2] ${C} вечер укроет долины внизу [1] звёзды зажгутся опять вверху [2] ${C}`;

const box = document.createElement("div");
let root: ReturnType<typeof createRoot>;
let closed: number;
/** Что «услышит» программа в каждой записи. Ошибка: строкой, которая начинается с «!». */
let songs: Record<string, string>;
const heard = vi.fn(async (audio: string, _language: string, _separate: boolean) => {
  const what = songs[audio] ?? SUNG;
  if (what.startsWith("!")) throw new ApiError(what.slice(1), 400);
  return { id: `j${audio}`, status: "done" as const, stage: "listen", progress: 1, result: { words: voice(what), duration: 9, device: "cpu", separated: false, seconds: 1 } };
});
const idOf = (name: string) => [...name].map((c) => (c.codePointAt(0)! % 16).toString(16)).join("").padEnd(24, "0").slice(0, 24);
const file = (name: string, text = "звук") => new File([text], name, { type: name.endsWith("mp3") ? "audio/mpeg" : "text/plain" });

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren(box);
  closed = 0;
  songs = {};
  heard.mockClear();
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
  HTMLElement.prototype.scrollIntoView ??= () => {};
  Object.assign(api, {
    status: async () => ({ app: "skala-slides", version: "0", remote: false, busy: false, home: "", asr: { ready: true, device: "cpu", canSeparate: true } }),
    addAudio: async (f: File) => ({ id: idOf(f.name), name: f.name, duration: 125 }),
    transcribe: heard, peaks: async () => [], cancel: vi.fn(async () => {}),
  });
  useEditor.getState().open({ ...newProject("Служение"), id: "p1" });
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  useSet.getState().close();
});

const open = (start: Parameters<typeof AddSong>[0]["start"]) => act(async () => root.render(<AddSong start={start} onClose={() => closed++} />));
/** Экран закрыли, а потом открыли снова: в памяти от него ничего не осталось. */
const again = async (start: Parameters<typeof open>[0]) => {
  await act(async () => root.unmount());
  root = createRoot(box);
  await open(start);
};
const scope = () => box.querySelector("dialog") ?? box;
const button = (name: string | RegExp, within: Element = scope()) => [...within.querySelectorAll("button")].find((b) => {
  const label = b.textContent.replaceAll("\u00a0", " ");
  return typeof name === "string" ? label === name || b.getAttribute("aria-label") === name : name.test(label);
})!;
const press = (name: string | RegExp, within?: Element) => act(async () => button(name, within).click());
const text = () => scope().textContent!.replaceAll("\u00a0", " ");
const rows = () => [...box.querySelectorAll<HTMLElement>(".set-row")];
const statuses = () => rows().map((r) => r.querySelector(".state")!.textContent!.replaceAll("\u00a0", " "));
const write = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const recognise = async (language = "ru") => {
  await act(async () => box.querySelector<HTMLInputElement>(`input[name="language"][value="${language}"]`)!.click());
  await press(/^Распознать/);
};
const choose = (...files: File[]) => act(async () => {
  const input = box.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { value: files, configurable: true });
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
const project = () => useEditor.getState().project!;
const edit = useEditor.getState().edit;
const lines = () => flatten(project()).flatMap((s) => (s.type === "lyrics" ? s.lines : []));
/** Строки таблицы сверки: «текст | запись». */
const table = () => [...box.querySelectorAll(".compare tr.line")].map((r) => [...r.querySelectorAll("td.mine, td.heard")].map((d) => d.textContent).join(" | "));

describe("несколько песен", () => {
  test("файлы встают списком, о языке спрашивают один раз, до ответа ничего не слушают", async () => {
    await open({ files: [file("Первая.mp3"), file("Вторая.mp3"), file("Третья.txt", TEXT)] });
    expect(text()).toContain("На каком языке эти песни?");
    expect(text()).toContain("Первая.mp3");
    expect(text()).toContain("Вторая.mp3");
    expect(heard).not.toHaveBeenCalled();
    await recognise("kk");
    expect(heard.mock.calls).toEqual([[idOf("Первая.mp3"), "kk", false], [idOf("Вторая.mp3"), "kk", false]]);
    expect(rows()).toHaveLength(3);
    expect(statuses()).toEqual(["Сомнительных слов нет", "Сомнительных слов нет", "Готова к слайдам"]);
  });

  test("у каждой песни может быть свой язык", async () => {
    await open({ files: [file("Первая.mp3"), file("Вторая.mp3")] });
    const own = [...box.querySelectorAll<HTMLSelectElement>("dialog select")];
    await act(async () => { own[1]!.value = "kk"; own[1]!.dispatchEvent(new Event("change", { bubbles: true })); });
    await recognise("ru");
    expect(heard.mock.calls.map((c) => c[1])).toEqual(["ru", "kk"]);
  });

  test("слайды всех песен создаются разом и в своём порядке, отмена убирает их тоже разом", async () => {
    await open({ files: [file("Первая.mp3"), file("Вторая.txt", TEXT)] });
    await recognise();
    await press("Выше", rows()[1]);
    await write(rows()[0]!.querySelector("input")!, "Новое название");
    await press("Создать слайды: 2 песни");
    expect(project().songs.map(songTitle)).toEqual(["Новое название", "Первая"]);
    expect(closed).toBe(1);
    expect(useSet.getState().items).toEqual([]);
    await act(async () => useEditor.getState().undo());
    expect(project().songs).toEqual([]);
  });

  test("название можно стереть и набрать заново, а оставили пустым: вернётся имя файла", async () => {
    await open({ files: [file("Первая.txt", TEXT), file("Вторая.txt", TEXT)] });
    await press("Проверить", rows()[0]);
    await write(box.querySelector<HTMLInputElement>(".review .deck-title")!, "Не то");
    await press("Назад");
    const title = () => rows()[0]!.querySelector("input")!;
    expect(title().value).toBe("Не то");
    await write(title(), "");
    expect(title().value).toBe("");
    await act(async () => void title().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(title().value).toBe("Первая");
    await press("Создать слайды: 2 песни");
    expect(project().songs.map((x) => x.title)).toEqual(["Первая", "Вторая"]);
  });

  test("новые песни встают после выбранной", async () => {
    useEditor.getState().edit((p) => { for (const t of ["А\n\nРаз\n\nДва", "Б\n\nТри\n\nЧетыре"]) p.songs.push(songFromDraft(parseLyrics(t), p)); });
    await open({ files: [file("Между.txt", TEXT)], after: project().songs[0]!.id });
    await press("Создать слайды");
    expect(project().songs.map(songTitle)).toEqual(["А", "Между", "Б"]);
  });

  test("одна песня не распозналась: остальные готовы, эту можно убрать или повторить", async () => {
    songs[idOf("Первая.mp3")] = "!Голос в записи не найден. Возможно, это минусовка.";
    await open({ files: [file("Первая.mp3"), file("Вторая.mp3")] });
    await recognise();
    expect(rows()[0]!.textContent).toContain("Голос в записи не найден");
    expect(statuses()[1]).toBe("Сомнительных слов нет");
    await press("Отделить голос и попробовать снова", rows()[0]);
    await press(/^Распознать/);
    expect(heard.mock.calls.at(-1)).toEqual([idOf("Первая.mp3"), "ru", true]);
    await press("Убрать из набора", rows()[0]);
    expect(rows()).toHaveLength(1);
    await press("Создать слайды");
    expect(project().songs.map(songTitle)).toEqual(["Вторая"]);
  });

  test("часть файлов не подошла, остался один текст: он не открывается сразу, иначе ошибок не увидеть", async () => {
    Object.assign(api, { addAudio: async () => Promise.reject(new ApiError("Этот файл не похож на аудио.", 400)) });
    await open({ files: [file("Первая.mp3"), file("Вторая.txt", TEXT)] });
    expect(box.querySelector(".review")).toBeNull();
    expect(text()).toContain("«Первая.mp3»: Этот файл не похож на аудио.");
    expect(rows()).toHaveLength(1);
  });

  test("нераспознанные остаются в наборе, готовые можно забрать сразу", async () => {
    await open({ files: [file("Первая.mp3"), file("Вторая.txt", TEXT)] });
    await press("Назад");
    await press("Создать слайды");
    expect(project().songs.map(songTitle)).toEqual(["Вторая"]);
    expect(useSet.getState().items.map((x) => x.audio!.name)).toEqual(["Первая.mp3"]);
  });

  test("проверяют по одной: после первой открывается следующая", async () => {
    await open({ files: [file("Первая.txt", TEXT), file("Вторая.txt", TEXT)] });
    await press("Проверить", rows()[0]);
    expect(box.querySelector<HTMLInputElement>(".review .deck-title")!.value).toBe("Первая");
    await press(/^Дальше/);
    expect(box.querySelector<HTMLInputElement>(".review .deck-title")!.value).toBe("Вторая");
    await press("Готово");
    expect(statuses()).toEqual(["Проверена", "Проверена"]);
  });
});

describe("запись и готовый текст", () => {
  test("текст прикладывают там же, где отвечают о языке; на слайды идёт он, а не услышанное", async () => {
    songs[idOf("Песня рассвета.mp3")] = SUNG.replaceAll("стороне", "стране");
    await open({ files: [file("Песня рассвета.mp3")] });
    await write(box.querySelector("dialog textarea")!, TEXT);
    await recognise();
    expect(box.querySelector(".compare")).not.toBeNull();
    expect(table()).toEqual(["Ты на моей стороне всегда | Ты на моей стране всегда"]);
    expect([...box.querySelectorAll(".compare mark")].map((m) => m.textContent)).toEqual(["стороне", "стране"]);
    await press("Создать слайды");
    expect(lines()).toContain("Ты на моей стороне всегда");
    expect(lines().join()).not.toContain("стране");
    expect(project().songs[0]!.check).toMatchObject({ text: "given", open: 1 });
  });

  const ready = async (sung: string, words = TEXT) => {
    songs[idOf("а.mp3")] = sung;
    await open({ files: [file("а.mp3")] });
    await write(box.querySelector("dialog textarea")!, words);
    await recognise();
  };
  test("оставить свой текст", async () => {
    await ready(SUNG.replaceAll("стороне", "стране"));
    await press("Оставить мой");
    expect(table()).toEqual([]);
    expect(text()).toContain("Всё сверено");
    await press("Создать слайды");
    expect(lines()).toContain("Ты на моей стороне всегда");
    expect(project().songs[0]!.check!.open).toBe(0);
  });
  test("взять из записи", async () => {
    await ready(SUNG.replaceAll("стороне", "стране"));
    await press("Взять из записи");
    await press("Создать слайды");
    expect(lines()).toContain("Ты на моей стране всегда");
  });
  test("исправить вручную", async () => {
    await ready(SUNG.replaceAll("стороне", "стране"));
    await press("Исправить");
    const input = box.querySelector<HTMLInputElement>(".compare input")!;
    expect(input.value).toBe("Ты на моей стороне всегда");
    await write(input, "Ты у меня на стороне всегда");
    await act(async () => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(table()).toEqual([]);
    await press("Создать слайды");
    expect(lines()).toContain("Ты у меня на стороне всегда");
  });
  test("заглянули в правку и ничего не поменяли: это ещё не решение", async () => {
    await ready(SUNG.replaceAll("стороне", "стране"));
    await press("Исправить");
    await act(async () => box.querySelector<HTMLInputElement>(".compare input")!.blur());
    expect(box.querySelector(".compare input")).toBeNull();
    expect(table()).toHaveLength(1);
  });
  test("весь текст рядом с записью тоже можно посмотреть", async () => {
    await ready(SUNG);
    expect(text()).toContain("Всё сверено");
    await act(async () => [...box.querySelectorAll<HTMLInputElement>(".segmented input")].find((i) => i.parentElement!.textContent!.includes("Весь текст"))!.click());
    expect(table()).toHaveLength(7);
    expect(table()[0]).toBe("Утро встаёт над спящей горой | утро встаёт над спящей горой");
  });
  test("порядок частей из записи берут только по кнопке", async () => {
    await ready(`${SUNG} ${C}`);
    expect(text()).toContain("1 куплет, Припев, 2 куплет, Припев, Припев");
    expect(useSet.getState().items[0]!.review?.order.length ?? 4).toBe(4);
    await press("Взять порядок из записи");
    await press("Создать слайды");
    expect(project().songs[0]!.order).toHaveLength(5);
  });
  test("чужая запись: программа предупреждает и предлагает выход, а текст не трогает", async () => {
    await ready("ветер по полю листья несёт [1] завтра дорога нас позовёт [1] дом мой не здесь и не вдали [1] там где горит огонь");
    expect(text()).toContain("Похоже, это запись другой песни");
    expect(table()).toEqual([]);
    await press("Взять слова из записи");
    expect(box.querySelector(".compare")).toBeNull();
    expect([...box.querySelectorAll<HTMLTextAreaElement>(".sheet textarea")].map((t) => t.value).join("\n")).toContain("Дом мой не здесь");
  });

  test("слова взяли из записи: свой текст не пропал, он остался в наборе отдельной песней", async () => {
    await ready("ветер по полю листья несёт [1] завтра дорога нас позовёт [1] дом мой не здесь и не вдали [1] там где горит огонь");
    await press("Взять слова из записи");
    await press("Назад");
    expect(rows()).toHaveLength(2);
    expect(rows()[1]!.textContent).toMatch(/Готовый текст, 7\sстрок/);
  });
  test("запись прикладывают прямо с проверки текста, и правки в нём остаются", async () => {
    songs[idOf("запись.mp3")] = SUNG.replaceAll("стороне", "стране");
    await open({ files: [file("Песня.txt", TEXT)] });
    await write(box.querySelector(".sheet textarea")!, "Утро встаёт над тихой горой\nСвет разливается тихо вдаль");
    await press("Сверить с записью");
    await choose(file("запись.mp3"));
    await recognise();
    expect(table()).toEqual(["Утро встаёт над тихой горой | утро встаёт над спящей горой", "Ты на моей стороне всегда | Ты на моей стране всегда"]);
  });
  test("готовый текст прикладывают прямо с проверки услышанного", async () => {
    await open({ files: [file("а.mp3")] });
    await recognise();
    expect(box.querySelector(".compare, .agreed")).toBeNull();
    await press("Сверить с готовым текстом");
    await write(box.querySelector("dialog textarea")!, TEXT);
    await press("Готово");
    expect(text()).toContain("Всё сверено");
  });
  test("голос в записи не нашёлся, а текст есть: слайды делаются из текста", async () => {
    await ready("!Голос в записи не найден. Возможно, это минусовка.");
    expect(text()).toContain("Голос в записи не найден");
    await press("Создать слайды");
    expect(lines()).toContain("Ты на моей стороне всегда");
  });

  test("файлы с одинаковыми именами сами не соединяются: программа спрашивает", async () => {
    await open({ files: [file("Великий Бог.mp3"), file("великий бог.txt", TEXT)] });
    await press("Назад");
    expect(rows()).toHaveLength(2);
    expect(text()).toContain("Это одна песня?");
    await press("Соединить");
    expect(rows()).toHaveLength(1);
    expect(rows()[0]!.textContent).toContain("Великий Бог.mp3, 2:05");
    expect(rows()[0]!.textContent).toMatch(/Готовый текст, 7\sстрок/);
  });
  test("текст с другим именем человек прикладывает к записи сам, а потом может отделить", async () => {
    await open({ files: [file("запись 7.mp3"), file("слова.txt", TEXT)] });
    await press("Назад");
    expect(text()).not.toContain("Это одна песня?");
    await press("Добавить текст", rows()[0]);
    await press(/слова/);
    expect(rows()).toHaveLength(1);
    await press("Отделить текст", rows()[0]);
    expect(rows()).toHaveLength(2);
  });
});

describe("готовый текст", () => {
  const TWO = `Песня рассвета\n\n${TEXT}\n\n\nДорога домой\n\n1 куплет\nВетер по полю листья несёт\nЗавтра дорога нас позовёт`;
  test("в поле вставили две песни: программа предлагает разделить, но не делит сама", async () => {
    await open({});
    await write(box.querySelector(".paste")!, TWO);
    expect(text()).toContain("Похоже, здесь 2 песни: «Песня рассвета», «Дорога домой»");
    await press("Разделить на 2 песни");
    expect(rows().map((r) => r.querySelector("input")!.value)).toEqual(["Песня рассвета", "Дорога домой"]);
    expect(heard).not.toHaveBeenCalled();
    await press("Создать слайды: 2 песни");
    expect(project().songs.map(songTitle)).toEqual(["Песня рассвета", "Дорога домой"]);
  });
  test("это одна песня: так и остаётся", async () => {
    await open({});
    await write(box.querySelector(".paste")!, TWO);
    await press("Это одна песня");
    expect(box.querySelector(".review")).not.toBeNull();
  });
  test("в файле две песни: предложение видно в его строке", async () => {
    await open({ files: [file("сборник.txt", TWO)] });
    expect(rows()[0]!.textContent!.replaceAll("\u00a0", " ")).toContain("Похоже, здесь 2 песни");
    await press("Разделить на 2 песни", rows()[0]);
    expect(rows()).toHaveLength(2);
  });
});

describe("песня, которая уже есть в презентации", () => {
  test("к песне из текста приложили запись: текст остаётся, видны расхождения, решение сразу на слайдах", async () => {
    useEditor.getState().edit((p) => void p.songs.push(songFromDraft(parseLyrics(TEXT), p, { title: "Песня рассвета" })));
    songs[idOf("запись.mp3")] = SUNG.replaceAll("стороне", "стране");
    await open({ song: project().songs[0]!.id, files: [file("запись.mp3")] });
    await recognise();
    expect(table()).toEqual(["Ты на моей стороне всегда | Ты на моей стране всегда"]);
    expect(useSet.getState().items).toEqual([]);
    await press("Взять из записи");
    expect(project().songs).toHaveLength(1);
    expect(lines()).toContain("Ты на моей стране всегда");
    await press("Готово");
    expect(closed).toBe(1);
    expect(project().songs[0]).toMatchObject({ audio: { name: "запись.mp3" }, check: { text: "given", open: 0 } });
  });

  /** Песня из презентации, запись к ней уже приложена. Поют другое в трёх строках. */
  const withRecord = () => {
    const record = { audio: { id: idOf("запись.mp3"), name: "запись.mp3", duration: 125 }, words: voice(SUNG.replaceAll("стороне", "стране").replaceAll("опять", "снова")) };
    edit((p) => void p.songs.push({ ...songFromDraft(parseLyrics(TEXT), p, { title: "Песня рассвета" }), ...record, check: { text: "given", settled: [], open: 3 } }));
    return project().songs[0]!.id;
  };
  const HEART = "Сердце моё опять поёт | сердце моё снова поёт";
  const SIDE = "Ты на моей стороне всегда | Ты на моей стране всегда";
  const STARS = "Звёзды зажгутся опять вверху | звёзды зажгутся снова вверху";

  test("ушли со сверки кнопкой «Назад» и вернулись: решения и правки на месте", async () => {
    const song = withRecord();
    await open({ song });
    expect(table()).toEqual([HEART, SIDE, STARS]);
    await press("Оставить мой");
    await press("Взять из записи");
    await press("Назад");
    expect(closed).toBe(1);
    expect(lines()).toContain("Ты на моей стране всегда");
    expect(project().songs[0]!.check!.open).toBe(1);
    await again({ song });
    expect(table()).toEqual([STARS]);
  });

  test("программу закрыли посреди сверки: решения и правки уже сохранены", async () => {
    const song = withRecord();
    const saved: unknown[] = [];
    Object.assign(api, { save: async (_id: string, p: unknown, rev: number) => { saved.push(structuredClone(p)); return { rev: rev + 1, updatedAt: "" }; } });
    await open({ song });
    await press("Оставить мой");
    await press("Взять из записи");
    await act(async () => void window.dispatchEvent(new Event("pagehide")));
    useEditor.getState().open(readProject(saved.at(-1)));
    await again({ song });
    expect(table()).toEqual([STARS]);
    expect(lines()).toContain("Ты на моей стране всегда");
  });

  test("заглянули и ничего не решили: презентация не изменилась", async () => {
    const song = withRecord();
    const before = project();
    await open({ song });
    await press("Назад");
    expect(project()).toBe(before);
  });

  test("передумали: одна отмена возвращает песню, какой она была до сверки", async () => {
    const song = withRecord();
    const before = project().songs;
    await open({ song });
    const clock = vi.spyOn(Date, "now");
    for (const minute of [1, 2, 3]) {
      clock.mockReturnValue(1.8e12 + minute * 60_000);
      await press("Взять из записи");
    }
    clock.mockRestore();
    await press("Назад");
    expect(lines()).toContain("Звёзды зажгутся снова вверху");
    await act(async () => useEditor.getState().undo());
    expect(project().songs).toEqual(before);
  });

  const byParts = () => act(async () => [...box.querySelectorAll<HTMLInputElement>(".segmented input")].find((i) => i.parentElement!.textContent!.includes("Текст по частям"))!.click());
  test("строку дописали и стёрли: своё деление на слайды осталось", async () => {
    const song = withRecord();
    edit((p) => { const [part] = p.songs[0]!.parts; Object.assign(part!, { manual: true, slides: part!.slides[0]!.lines.map((l, i) => ({ id: `свой${i}`, lines: [l] })) }); });
    const before = project().songs[0]!.parts;
    await open({ song });
    await byParts();
    const area = box.querySelector<HTMLTextAreaElement>(".sheet textarea")!;
    const was = area.value;
    await write(area, `${was}\nлишняя строка`);
    await write(area, was);
    await press("Назад");
    expect(project().songs[0]!.parts).toEqual(before);
  });

  test("стёрли весь текст и ушли: песня в презентации осталась прежней", async () => {
    const song = withRecord();
    const before = lines();
    await open({ song });
    await byParts();
    for (const area of box.querySelectorAll<HTMLTextAreaElement>(".sheet textarea")) await write(area, "У");
    for (const area of box.querySelectorAll<HTMLTextAreaElement>(".sheet textarea")) await write(area, "");
    await press("Назад");
    expect(lines()).toEqual(before);
  });

  test("посреди сверки взяли версию из другого окна: виден её текст, и прежний его не затирает", async () => {
    const song = withRecord();
    const other = produce(project(), (p) => { p.rev = 5; p.songs[0]!.parts[0]!.slides[0]!.lines[0] = "Утро встаёт над тихой горой"; });
    Object.assign(api, { keepVersion: async () => {} });
    await open({ song });
    await press("Оставить мой");
    await act(async () => { useEditor.setState({ saving: "conflict", other }); useEditor.getState().resolve("theirs"); });
    expect(table()).toEqual(["Утро встаёт над тихой горой | утро встаёт над спящей горой", HEART, SIDE, STARS]);
    await press("Оставить мой");
    await press("Назад");
    expect(lines()).toContain("Утро встаёт над тихой горой");
  });

  test("в другом окне эту песню удалили: сверка закрывается, а песня не возвращается сама", async () => {
    const song = withRecord();
    const other = produce(project(), (p) => { p.rev = 5; p.songs = []; });
    Object.assign(api, { keepVersion: async () => {} });
    await open({ song });
    await act(async () => { useEditor.setState({ saving: "conflict", other }); useEditor.getState().resolve("theirs"); });
    expect(closed).toBe(1);
    expect(project().songs).toEqual([]);
  });

  /** К песне приложили запись и, пока она слушается, закрыли экран. Возвращает то, что закончит распознавание. */
  const leaveListening = async () => {
    edit((p) => void p.songs.push(songFromDraft(parseLyrics(TEXT), p, { title: "Песня рассвета" })));
    let done!: (job: unknown) => void;
    heard.mockResolvedValueOnce({ id: "долгое", status: "running", stage: "listen", progress: 0.4 } as never);
    Object.assign(api, { job: () => new Promise((ok) => (done = ok)) });
    await open({ song: project().songs[0]!.id, files: [file("запись.mp3")] });
    await recognise();
    await act(async () => new Promise((ok) => setTimeout(ok, 450)));
    await act(async () => root.unmount());
    root = createRoot(box);
    return () => act(async () => done({ id: "долгое", status: "done", stage: "listen", progress: 1, result: { words: voice(SUNG.replaceAll("стороне", "стране")), duration: 125, device: "cpu", separated: false, seconds: 1 } }));
  };

  test("пока слушалась запись, песню поправили в редакторе: сверяется новый текст, прежний его не затирает", async () => {
    const finish = await leaveListening();
    edit((p) => void (p.songs[0]!.parts[0]!.slides[0]!.lines[0] = "Утро встаёт над тихой горой"));
    await finish();
    await open({});
    expect(statuses()).toEqual(["Расходится с записью: 2 места"]);
    await press("Проверить");
    expect(table()).toEqual(["Утро встаёт над тихой горой | утро встаёт над спящей горой", SIDE]);
    await press("Оставить мой");
    await press("Назад");
    expect(project().songs).toHaveLength(1);
    expect(lines()).toContain("Утро встаёт над тихой горой");
    expect(project().songs[0]).toMatchObject({ audio: { name: "запись.mp3" }, check: { open: 1 } });
  });

  test("то же, но на слайды отправили сразу весь набор: правка из редактора цела", async () => {
    const finish = await leaveListening();
    edit((p) => void (p.songs[0]!.parts[0]!.slides[0]!.lines[0] = "Утро встаёт над тихой горой"));
    await finish();
    await open({});
    await press("Приложить запись");
    expect(project().songs).toHaveLength(1);
    expect(lines()).toContain("Утро встаёт над тихой горой");
    expect(project().songs[0]).toMatchObject({ audio: { name: "запись.mp3" }, check: { text: "given", open: 2 } });
  });

  test("в наборе рядом новая песня: «Дальше» ведёт от неё к песне из презентации, а «Готово» обратно к списку", async () => {
    const finish = await leaveListening();
    edit((p) => void (p.songs[0]!.title = "Рассвет"));
    await finish();
    await open({ files: [file("Вечерняя.txt", TEXT)] });
    expect(rows().map((r) => r.querySelector("input")!.value)).toEqual(["Рассвет", "Вечерняя"]);
    await press("Проверить", rows()[1]);
    await press(/^Дальше/);
    expect(box.querySelector<HTMLInputElement>(".review .deck-title")!.value).toBe("Рассвет");
    await press("Готово");
    expect(closed).toBe(0);
    expect(statuses()).toEqual(["Проверена"]);
    expect(project().songs.map(songTitle)).toEqual(["Рассвет"]);
  });

  test("песню удалили, пока слушалась её запись: в наборе остались запись и текст, сама песня не вернулась", async () => {
    const finish = await leaveListening();
    edit((p) => void (p.songs = []));
    await finish();
    await open({});
    expect(project().songs).toEqual([]);
    expect(rows()[0]!.textContent).toMatch(/Готовый текст, 7\sстрок/);
    await press("Создать слайды");
    expect(project().songs.map(songTitle)).toEqual(["Песня рассвета"]);
    expect(lines()).toContain("Ты на моей стороне всегда");
  });
});

test("экран закрыли посреди работы: в редакторе видно, что песни готовятся, и к ним можно вернуться", async () => {
  const again = vi.fn();
  await open({ files: [file("Первая.txt", TEXT), file("Вторая.txt", TEXT)] });
  await act(async () => root.render(<TextPanel onAdd={again} onReview={() => {}} />));
  expect(box.textContent!.replaceAll("\u00a0", " ")).toContain("В наборе 2 песни");
  await press("Открыть набор");
  expect(again).toHaveBeenCalledTimes(1);
});
