// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newProject } from "../core/project";
import { api, ApiError } from "../state/api";
import { useEditor } from "../state/editor";
import { AddSong } from "./AddSong";

vi.mock("../state/fonts", () => ({ measure: (t: string) => t.length * 40, cssFamily: (f: string) => f, useFonts: () => 0 }));
vi.mock("../state/player", () => ({ usePlayer: () => null, useHeard: (_p: unknown, _f: unknown, otherwise: unknown) => otherwise }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const AUDIO = { id: "a1", name: "Песня рассвета.mp3", duration: 125 };
const WORDS = ["Утро", "встаёт", "над", "рекой."].map((w, i) => ({ w, s: i, e: i + 0.5, p: 0.9 }));
const done = <T,>(result: T) => ({ id: "j1", status: "done" as const, stage: "listen", progress: 1, result });
const file = (name = AUDIO.name) => new File(["звук"], name, { type: name.endsWith(".mp3") ? "audio/mpeg" : "text/plain" });

const box = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const heard = vi.fn((_audio: string, _language: string, _separate: boolean) => Promise.resolve(done({ words: WORDS, duration: 125, device: "cpu", separated: false, seconds: 1 })));
const copied = vi.fn(() => Promise.resolve(AUDIO));

beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren(box);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  heard.mockClear();
  copied.mockClear();
  Object.assign(api, {
    status: () => Promise.resolve({ app: "skala-slides", version: "0", remote: false, asr: { ready: true, device: "cpu", canSeparate: true } }),
    addAudio: copied,
    audioByLink: vi.fn(() => Promise.resolve(done(AUDIO))),
    transcribe: heard,
    peaks: () => Promise.resolve([]),
  });
  useEditor.getState().open({ ...newProject("Проба"), id: "p1" });
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

const open = (start: { file?: File; song?: string }) => act(async () => root.render(<AddSong start={start} onClose={() => {}} />));
// Пока открыто окно с вопросом, остальной экран человеку недоступен.
const button = (name: string | RegExp) => [...(box.querySelector("dialog") ?? box).querySelectorAll("button")].find((b) => (typeof name === "string" ? b.textContent === name || b.getAttribute("aria-label") === name : name.test(b.textContent)))!;
const press = (name: string | RegExp) => act(async () => button(name).click());
const question = () => box.querySelector("dialog")?.textContent ?? "";
const choose = (value: string) => act(async () => box.querySelector<HTMLInputElement>(`input[name="language"][value="${value}"]`)!.click());
const chosen = () => box.querySelector<HTMLInputElement>('input[name="language"]:checked')?.value;

test("файл принят, но без ответа о языке программа не слушает", async () => {
  await open({ file: file() });
  expect(question()).toContain("На каком языке эта песня?");
  expect(question()).toContain("Песня рассвета.mp3");
  expect(chosen()).toBeUndefined();
  expect(button("Распознать").disabled).toBe(true);
  expect(copied).toHaveBeenCalledTimes(1);
  expect(heard).not.toHaveBeenCalled();
});

test("запись, отпущенная в миг, когда под курсором сменился элемент, не теряется", async () => {
  await open({});
  for (const type of ["dragenter", "dragover"]) {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"] } });
    await act(async () => box.querySelector(".zone strong")!.dispatchEvent(e));
    expect([type, e.defaultPrevented]).toEqual([type, true]);
  }
});

test("перерисовка экрана ничего не запускает сама", async () => {
  await open({ file: file() });
  await choose("ru");
  await open({ file: file() });
  await open({ file: file() });
  expect(copied).toHaveBeenCalledTimes(1);
  expect(heard).not.toHaveBeenCalled();
});

test.each(["ru", "kk", "en", "ru-kk", "ru-en", "auto"])("язык %s уходит на сервер таким, каким его выбрали", async (language) => {
  await open({ file: file() });
  await choose(language);
  await press("Распознать");
  expect(heard.mock.calls).toEqual([["a1", language, false]]);
  expect(box.querySelector(".review")).not.toBeNull();
});

test("про автоматическое определение сказано, что это дольше", async () => {
  await open({ file: file() });
  expect(question()).toContain("Не знаю, определить автоматически");
  expect(question()).toContain("Это может занять больше времени");
});

test("закрыли окно с вопросом: запись осталась, второй раз её не копируют", async () => {
  await open({ file: file() });
  await press("Назад");
  expect(box.querySelector("dialog")).toBeNull();
  expect(box.textContent).toContain("Песня рассвета.mp3, 2:05");
  expect(heard).not.toHaveBeenCalled();
  await press("Распознать");
  expect(question()).toContain("На каком языке эта песня?");
  await choose("kk");
  await press("Распознать");
  expect(copied).toHaveBeenCalledTimes(1);
  expect(heard.mock.calls).toEqual([["a1", "kk", false]]);
});

test("прошлый язык отмечен, но вопрос задаётся для каждой песни", async () => {
  await open({ file: file() });
  await choose("ru-kk");
  await press("Распознать");
  await act(async () => root.unmount());
  root = createRoot(box);
  localStorage.removeItem("skala:review:p1");
  await open({ file: file("Другая.mp3") });
  expect(chosen()).toBe("ru-kk");
  expect(heard).toHaveBeenCalledTimes(1);
});

test("песня по ссылке тоже ждёт ответа о языке", async () => {
  await open({});
  const input = box.querySelector<HTMLInputElement>("#link")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "https://example.org/a.mp3");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(question()).toContain("На каком языке эта песня?");
  expect(heard).not.toHaveBeenCalled();
  await choose("en");
  await press("Распознать");
  expect(heard.mock.calls).toEqual([["a1", "en", false]]);
});

test("распознать заново: снова вопрос, а не прежний язык молча", async () => {
  await open({ file: file() });
  await choose("ru");
  await press("Распознать");
  await press("Распознать заново");
  expect(question()).toContain("На каком языке эта песня?");
  expect(chosen()).toBe("ru");
  expect(heard).toHaveBeenCalledTimes(1);
  await choose("ru-en");
  await press("Распознать");
  expect(heard.mock.calls[1]).toEqual(["a1", "ru-en", false]);
  expect(copied).toHaveBeenCalledTimes(1);
});

test("голос не нашёлся: отделить его и спросить о языке ещё раз", async () => {
  heard.mockRejectedValueOnce(new ApiError("Голос в записи не найден.", 400));
  await open({ file: file() });
  await choose("ru");
  await press("Распознать");
  expect(box.textContent).toContain("Голос в записи не найден.");
  await press(/Отделить голос/);
  expect(heard).toHaveBeenCalledTimes(1);
  await press("Распознать");
  expect(heard.mock.calls[1]).toEqual(["a1", "ru", true]);
});

test("пока программа слушает, язык виден на экране, а запись можно остановить", async () => {
  heard.mockReturnValueOnce(Promise.resolve({ id: "j1", status: "running", stage: "listen", progress: 0.4 }) as never);
  Object.assign(api, { job: () => new Promise(() => {}), cancel: vi.fn(() => Promise.resolve()) });
  await open({ file: file() });
  await choose("ru-kk");
  await press("Распознать");
  expect(box.querySelector(".work")!.textContent).toContain("Язык: русский + казахский");
  expect(button("Отменить")).toBeTruthy();
});

test("готовый текст о языке не спрашивает", async () => {
  await open({ file: file("Песня рассвета.txt") });
  expect(box.querySelector("dialog")).toBeNull();
  expect(box.querySelector(".review")).not.toBeNull();
  expect(copied).not.toHaveBeenCalled();
});
