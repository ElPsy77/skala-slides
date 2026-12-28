// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import * as ops from "../core/set";
import { stepOf } from "../core/set";
import { voice } from "../core/voice.testing";
import { api, ApiError, type Heard, type Job, type KeptWords } from "./api";
import { setKey, useSet } from "./set";

const state = useSet.getState;
const steps = () => state().items.map((x) => [ops.titleOf(x) || x.copying || "", stepOf(x)]);
const file = (name: string, text = "звук") => new File([text], name, { type: name.endsWith("mp3") ? "audio/mpeg" : "text/plain" });
const settle = (ms = 3000) => vi.advanceTimersByTimeAsync(ms);
const listen = (...names: string[]) => state().listen(state().items.filter((x) => names.includes(ops.titleOf(x))).map((x) => ({ id: x.id, language: "ru" as const, separate: false })));

/** Сервер, который слушает по одной песне. finish(имя) заканчивает её. */
let jobs: (Job<Heard> & { audio: string })[];
/** Что программа записала на диск рядом с записями. */
let kept: Record<string, KeptWords>;
const finish = (audio: string, end: Partial<Job<Heard>> = {}) => {
  Object.assign(jobs.find((j) => j.audio === audio && (j.status === "running" || j.status === "queued"))!, { status: "done", progress: 1, result: { words: voice(`утро ${audio}`), duration: 9, device: "cpu", separated: false, seconds: 1 }, ...end });
  const next = jobs.find((j) => j.status === "queued");
  if (next) next.status = "running";
};
const idOf = (name: string) => [...name].map((c) => (c.codePointAt(0)! % 16).toString(16)).join("").padEnd(24, "0").slice(0, 24);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  jobs = [];
  kept = {};
  Object.assign(api, {
    heard: vi.fn(async (audio: string) => {
      if (!kept[audio]) throw new ApiError("Эту запись ещё не слушали.", 404);
      return kept[audio];
    }),
    addAudio: vi.fn(async (f: File) => {
      if (/плохой/.test(f.name)) throw new ApiError("Этот файл не похож на аудио.", 400);
      return { id: idOf(f.name), name: f.name, duration: 180 };
    }),
    transcribe: vi.fn(async (audio: string) => {
      const job = { id: `j${jobs.length + 1}`, audio, status: jobs.some((j) => j.status === "running") ? "queued" : "running", stage: "", progress: 0 } as (typeof jobs)[number];
      jobs.push(job);
      return { ...job };
    }),
    job: vi.fn(async (id: string) => {
      const job = jobs.find((j) => j.id === id);
      if (!job) throw new ApiError("Задание не найдено.", 404);
      return { ...job };
    }),
    cancel: vi.fn(async (id: string) => {
      const job = jobs.find((j) => j.id === id)!;
      const was = job.status;
      job.status = "cancelled";
      if (was === "running") { const next = jobs.find((j) => j.status === "queued"); if (next) next.status = "running"; }
    }),
  });
  state().open("p1");
});
afterEach(() => {
  state().close();
  vi.useRealTimers();
});

/** Страницу закрыли и открыли снова: в памяти ничего нет, осталось только то, что успели записать. */
async function reopen() {
  window.dispatchEvent(new Event("pagehide"));
  const saved = localStorage.getItem(setKey("p1"));
  state().close();
  useSet.setState({ project: "", items: [], live: {}, notes: [] });
  if (saved) localStorage.setItem(setKey("p1"), saved);
  state().open("p1");
  await settle();
}

describe("добавление", () => {
  test("несколько записей и текстов сразу: каждый файл отдельной песней, сам собой никто не соединился", async () => {
    await state().addFiles([file("Великий Бог.mp3"), file("В Твоих руках.mp3"), file("Великий Бог.txt", "Раз\n\nДва")]);
    expect(steps()).toEqual([["Великий Бог", "wait"], ["В Твоих руках", "wait"], ["Великий Бог", "ready"]]);
    expect(api.transcribe).not.toHaveBeenCalled(); // без ответа о языке не слушаем
  });
  test("записи копируются по одной: большие файлы не толкаются", async () => {
    let [now, most] = [0, 0];
    Object.assign(api, { addAudio: async (f: File) => { most = Math.max(most, ++now); await new Promise((ok) => setTimeout(ok, 100)); now--; return { id: idOf(f.name), name: f.name, duration: 1 }; } });
    const all = state().addFiles([file("а1.mp3"), file("а2.mp3"), file("а3.mp3")]);
    await settle();
    await all;
    expect(most).toBe(1);
    expect(state().items.every((x) => x.audio)).toBe(true);
  });
  test("один негодный файл не мешает остальным, и о нём сказано", async () => {
    await state().addFiles([file("плохой.mp3"), file("Хороший.mp3"), file("фото.png"), file("слайды.pptx")]);
    expect(steps()).toEqual([["Хороший", "wait"]]);
    expect(state().notes).toEqual([
      "«плохой.mp3»: Этот файл не похож на аудио.",
      expect.stringMatching(/«фото.png».*не подойдёт/),
      expect.stringMatching(/«слайды.pptx».*на главной странице/),
    ]);
  });
});

describe("очередь", () => {
  beforeEach(() => state().addFiles([file("Первая.mp3"), file("Вторая.mp3"), file("Третья.mp3")]));

  test("песни слушаются по очереди, у каждой свой ход", async () => {
    await listen("Первая", "Вторая", "Третья");
    await settle();
    const [a, b] = state().items;
    expect(state().live[a!.id]).toMatchObject({ queued: false });
    expect(state().live[b!.id]).toMatchObject({ queued: true });
    Object.assign(jobs[0]!, { stage: "listen", progress: 0.45 });
    await settle();
    expect(state().live[a!.id]).toMatchObject({ stage: "listen", progress: 0.45 });
    finish(idOf("Первая.mp3"));
    await settle();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "listen", "listen"]);
    expect(state().live[b!.id]).toMatchObject({ queued: false });
  });
  test("ошибка одной песни не теряет остальные", async () => {
    await listen("Первая", "Вторая", "Третья");
    finish(idOf("Первая.mp3"), { status: "error", error: "Голос в записи не найден.", result: undefined });
    await settle();
    finish(idOf("Вторая.mp3"));
    finish(idOf("Третья.mp3"));
    await settle();
    expect(steps().map(([, s]) => s)).toEqual(["wait", "ready", "ready"]);
    expect(state().items[0]!.problem).toContain("Голос в записи не найден");
    // Повторить можно только её, запись второй раз не копируется.
    await listen("Первая");
    finish(idOf("Первая.mp3"));
    await settle();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "ready", "ready"]);
    expect(state().items[0]).not.toHaveProperty("problem");
    expect(api.addAudio).toHaveBeenCalledTimes(3);
  });
  test("отмена одной песни: остальные слушаются дальше", async () => {
    await listen("Первая", "Вторая", "Третья");
    state().stop(state().items[1]!.id);
    expect(stepOf(state().items[1]!)).toBe("wait"); // сразу, не дожидаясь ответа
    await settle();
    expect(jobs.map((j) => j.status)).toEqual(["running", "cancelled", "queued"]);
    finish(idOf("Первая.mp3"));
    finish(idOf("Третья.mp3"));
    await settle();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "wait", "ready"]);
  });
  test("отмена всей очереди: готовое остаётся", async () => {
    await listen("Первая", "Вторая", "Третья");
    finish(idOf("Первая.mp3"));
    await settle();
    state().stopAll();
    await settle();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "wait", "wait"]);
    expect(jobs.map((j) => j.status)).toEqual(["done", "cancelled", "cancelled"]);
  });
  test("песню убрали из набора посреди распознавания: её больше не слушают", async () => {
    await listen("Первая", "Вторая");
    state().remove(state().items[0]!.id);
    await settle();
    expect(jobs[0]!.status).toBe("cancelled");
    expect(steps()).toEqual([["Вторая", "listen"], ["Третья", "wait"]]);
  });
  test("распознать заново: пока слушаем, прежние слова целы, а отмена их возвращает", async () => {
    await listen("Первая");
    finish(idOf("Первая.mp3"));
    await settle();
    const was = state().items[0]!.words;
    await listen("Первая");
    expect(stepOf(state().items[0]!)).toBe("listen");
    state().stop(state().items[0]!.id);
    expect(state().items[0]).toMatchObject({ words: was });
    expect(stepOf(state().items[0]!)).toBe("ready");
  });
});

describe("страницу закрыли", () => {
  test("тексты, услышанное и решения человека на месте", async () => {
    await state().addFiles([file("Первая.mp3"), file("Текст.txt", "Раз\n\nДва")]);
    await listen("Первая");
    finish(idOf("Первая.mp3"));
    await settle();
    state().change((d) => { d[1]!.title = "Моё название"; d[0]!.checked = true; });
    const before = JSON.parse(JSON.stringify(state().items));
    await reopen();
    expect(state().items).toEqual(before);
  });
  test("программа дослушала без нас: слова ждут", async () => {
    await state().addFiles([file("Первая.mp3"), file("Вторая.mp3")]);
    await listen("Первая", "Вторая");
    window.dispatchEvent(new Event("pagehide"));
    finish(idOf("Первая.mp3"));
    await reopen();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "listen"]);
    expect(api.transcribe).toHaveBeenCalledTimes(2); // заново слушать не начали
    finish(idOf("Вторая.mp3"));
    await settle();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "ready"]);
  });
  test("программу перезапустили: недослушанная песня просит начать снова, сама ничего не запускает", async () => {
    await state().addFiles([file("Первая.mp3"), file("Вторая.mp3")]);
    await listen("Первая", "Вторая");
    finish(idOf("Первая.mp3"));
    await settle();
    jobs = [];
    await reopen();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "wait"]);
    expect(state().items[1]!.problem).toContain("Распознать");
    expect(state().items[1]!.language).toBe("ru"); // ответ о языке помним
    expect(jobs).toEqual([]);
  });
  test("песни дослушались без нас, а программу потом закрыли: слова сохранились, слушать заново не нужно", async () => {
    await state().addFiles([file("Первая.mp3"), file("Вторая.mp3"), file("Третья.mp3")]);
    await listen("Первая", "Вторая", "Третья");
    window.dispatchEvent(new Event("pagehide"));
    kept[idOf("Первая.mp3")] = { language: "ru", separate: false, words: voice("утро встаёт") };
    kept[idOf("Вторая.mp3")] = { language: "en", separate: false, words: voice("the morning") }; // это с прошлого раза, на другом языке
    jobs = [];
    await reopen();
    expect(steps().map(([, s]) => s)).toEqual(["ready", "wait", "wait"]);
    expect(state().items[0]!.words!.map((w) => w.w)).toEqual(["утро", "встаёт"]);
    expect(state().items[1]!.problem).toContain("Распознать");
    expect(api.transcribe).toHaveBeenCalledTimes(3); // ни одну не начали слушать сами
  });
  test("ушли к другой презентации и вернулись: очередь не прервалась и песни не перепутались", async () => {
    await state().addFiles([file("Первая.mp3")]);
    await listen("Первая");
    state().open("p2");
    expect(state().items).toEqual([]);
    expect(jobs[0]!.status).toBe("running");
    finish(idOf("Первая.mp3"));
    await settle();
    expect(state().items).toEqual([]);
    state().open("p1");
    await settle();
    expect(steps()).toEqual([["Первая", "ready"]]);
  });
  test("непроверенная песня из версии 1.2.1 не потерялась", async () => {
    localStorage.setItem("skala:review:p3", JSON.stringify({ title: "Песня рассвета", accepted: [], order: [{ id: "o", part: "p" }], parts: [{ id: "p", kind: "verse", text: "Утро встаёт" }], words: voice("утро встаёт") }));
    state().open("p3");
    expect(steps()).toEqual([["Песня рассвета", "ready"]]);
    expect(ops.reviewOf(state().items[0]!, { maxChars: 40 })!.parts[0]!.text).toBe("Утро встаёт");
  });
  test("в браузере кончилось место: пока страница открыта, набор не теряется", async () => {
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("места нет", "QuotaExceededError"); });
    await state().addFiles([file("Голос дождя.txt", "Дождь по крыше тихо стучит")]);
    state().open("p1");
    expect(steps()).toEqual([["Голос дождя", "ready"]]);
    state().open("p2");
    expect(steps()).toEqual([]);
    state().open("p1");
    expect(steps()).toEqual([["Голос дождя", "ready"]]);
    full.mockRestore();
    state().remove(state().items[0]!.id);
    state().open("p2");
    state().open("p1");
    expect(steps()).toEqual([]);
  });
  test("набор закончился: в браузере от него ничего не остаётся", async () => {
    await state().addFiles([file("Текст.txt", "Раз")]);
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(setKey("p1"))).not.toBeNull();
    state().remove(state().items[0]!.id);
    window.dispatchEvent(new Event("pagehide"));
    expect(localStorage.getItem(setKey("p1"))).toBeNull();
  });
});
