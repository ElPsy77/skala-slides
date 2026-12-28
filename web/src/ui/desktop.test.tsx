// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { newProject } from "../core/project";
import { api, download, type Setup, type Status } from "../state/api";
import type { Updates } from "../state/desktop";
import { useEditor } from "../state/editor";
import { useDoing } from "../state/leaving";
import { setKey, useSet } from "../state/set";
import { useToasts } from "../state/toasts";
import { DesktopHost, newsText } from "./Desktop";
import { Home } from "./Home";
import { openHall } from "./launch";
import { SettingsDialog } from "./Settings";
import { ModelNotice } from "./Setup";
import { HistoryDialog } from "./Updates";

// Настольное окно узнают по window.__TAURI__, поэтому оно должно появиться раньше самой программы.
const { calls, answers } = vi.hoisted(() => {
  const calls: [string, unknown, unknown][] = [];
  const answers: Record<string, unknown> = {};
  window.__TAURI__ = {
    core: {
      invoke: (async (command: string, args: unknown, options: unknown) => {
        calls.push([command, args, options]);
        const a = answers[command];
        return typeof a === "function" ? a(args) : a;
      }) as never,
    },
  };
  return { calls, answers };
});
vi.mock("../state/fonts", () => ({ measure: (t: string) => t.length * 40, cssFamily: (f: string) => f, useFonts: () => 0 }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const row = (version: string, more = {}) => ({ version, channel: version.includes("-") ? "beta" : "stable", date: "2026-12-27", notes: `- Новое в ${version}`, size: 92_400_000, here: false, current: false, failed: false, fits: true, ...more }) as Updates["rows"][number];
const LIST: Updates = { phase: { kind: "idle" }, current: "1.2.0", enabled: true, channel: "stable", check: true, checked: 0, offer: "1.3.0", rows: [row("1.3.0"), row("1.2.0", { current: true, here: true }), row("1.1.5", { here: true }), row("1.0.0", { fits: false })] };
const STATUS: Status = { app: "skala-slides", version: "1.2.0", remote: false, busy: false, home: "C:\\Users\\я\\SkalaSlides", asr: { ready: true, device: "cpu", canSeparate: true, trouble: null } };
const SETUP: Setup = { model: { ready: false, left: 870_712_043 }, gpu: null, work: null, problem: "", note: "" };

const box = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  for (const k of Object.keys(answers)) delete answers[k];
  Object.assign(answers, { updates: LIST, about: { version: "1.2.0", installed: true, news: null } });
  document.body.replaceChildren(box);
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
  Object.assign(api, { status: async () => STATUS, projects: async () => [], setup: async () => SETUP, startSetup: async () => SETUP, stopSetup: async () => SETUP });
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

const show = (page: React.ReactNode) => act(async () => root.render(page));
const button = (name: string) => [...(box.querySelector("dialog") ?? box).querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name)!;
const press = (name: string) => act(async () => button(name).click());
const asked = (command: string) => calls.filter(([c]) => c === command).map(([, args]) => args);
const text = () => (box.querySelector("dialog") ?? box).textContent!.replaceAll("\u00a0", " ");

test("окно узнаёт, что главная страница открылась, и только потом программа ищет новую версию", async () => {
  await show(<Home />);
  const order = calls.map(([c]) => c).filter((c) => c === "ready" || c === "updates_check");
  expect(order).toEqual(["ready", "updates_check"]);
  expect(asked("updates_check")).toEqual([{ asked: false }]);
});

test("файл, отпущенный в миг, когда под курсором сменился элемент, главная страница не теряет", async () => {
  await show(<Home />);
  // Браузер отдаёт файл, только если отменены оба события. Сменился элемент: последним приходит dragenter.
  for (const type of ["dragenter", "dragover"]) {
    const e = Object.assign(new Event(type, { bubbles: true, cancelable: true }), { dataTransfer: { types: ["Files"] } });
    await act(async () => box.querySelector("h1")!.dispatchEvent(e));
    expect([type, e.defaultPrevented]).toEqual([type, true]);
  }
});

test("в предложении обновиться видно, что было, что будет, сколько скачивать и что изменилось", async () => {
  await show(<Home />);
  expect(text()).toContain("Доступна новая версия «Скалы»");
  expect(text()).toContain("1.3.0 от 27 декабря 2026, 92 МБ. Сейчас у вас 1.2.0.");
  expect(text()).toContain("Новое в 1.3.0");
  for (const name of ["Обновить сейчас", "Позже", "История версий"]) expect(button(name)).toBeTruthy();
  expect(asked("updates_get")).toEqual([]);
});

test("«Позже» убирает окно на сутки, но кнопка вверху остаётся", async () => {
  await show(<Home />);
  await press("Позже");
  expect(box.querySelector("dialog")).toBeNull();
  expect(button("Обновить до 1.3.0")).toBeTruthy();
  await act(async () => root.unmount());
  root = createRoot(box);
  await show(<Home />);
  expect(box.querySelector("dialog")).toBeNull();
});

test.each([
  ["вернулся с 1.3.0", { from: "1.3.0", to: "1.2.0", outcome: "returned" }],
  ["новая не заработала", { from: "1.2.0", to: "1.3.1", outcome: "failed", why: "" }],
])("человек только что %s: окно с предложением обновиться не выскакивает", async (_, news) => {
  answers.about = { version: "1.2.0", installed: true, news };
  await show(<Home />);
  expect(box.querySelector("dialog")).toBeNull();
  expect(button("Обновить до 1.3.0")).toBeTruthy();
  expect(asked("news_seen").length).toBe(1);
});

test("версию, с которой ушли, программа сама больше не предлагает", async () => {
  answers.about = { version: "1.2.0", installed: true, news: { from: "1.3.0", to: "1.2.0", outcome: "returned" } };
  await show(<Home />);
  answers.about = { version: "1.2.0", installed: true, news: null };
  await act(async () => root.unmount());
  root = createRoot(box);
  vi.setSystemTime(Date.now() + 40 * 86_400_000);
  await show(<Home />);
  expect(box.querySelector("dialog")).toBeNull();
  vi.useRealTimers();
});

test("обновление: скачать, дождаться проверки, сохранить правки и только потом сменить версию", async () => {
  await show(<Home />);
  answers.updates = { ...LIST, phase: { kind: "ready", version: "1.3.0" } };
  await press("Обновить сейчас");
  await vi.waitFor(() => expect(asked("updates_apply")).toEqual([{ version: "1.3.0", projects: 0 }]));
  expect(asked("updates_get")).toEqual([{ version: "1.3.0" }]);
});

test.each([
  ["сама ищет новую версию", { kind: "looking" }],
  ["останавливает прежнюю загрузку", { kind: "getting", version: "1.3.0", done: 5, total: 9, checking: false }],
])("«Обновить сейчас», нажатое, пока программа %s, не пропадает", async (_, busy) => {
  await show(<Home />);
  answers.updates = { ...LIST, phase: busy }; // окно занято и просьбу пропустит
  await press("Обновить сейчас");
  expect(asked("updates_get")).toHaveLength(1);
  answers.updates = LIST; // освободилось
  await vi.waitFor(() => expect(asked("updates_get")).toHaveLength(2), 2000);
});

test("новая версия узнаёт, сколько презентаций было видно: если увидит меньше, прежняя вернётся", async () => {
  api.projects = async () => [{ id: "a", title: "Одна", songs: [], slideCount: 0, cover: null, createdAt: "", updatedAt: "" }];
  await show(<Home />);
  expect(asked("ready")).toEqual([{ projects: 1 }]);
  answers.updates = { ...LIST, phase: { kind: "ready", version: "1.3.0" } };
  await press("Обновить сейчас");
  await vi.waitFor(() => expect(asked("updates_apply")).toEqual([{ version: "1.3.0", projects: 1 }]));
});

test("экран зала не открылся: человек узнаёт об этом, а не смотрит на пустой проектор", async () => {
  answers.open_hall = () => Promise.reject("нет второго экрана");
  openHall("p1");
  await vi.waitFor(() => expect(useToasts.getState().list.at(-1)?.text).toContain("Экран для зала не открылся"));
});

test("пока программа слушает песню, версию не меняют", async () => {
  api.status = async () => ({ ...STATUS, busy: true });
  await show(<Home />);
  answers.updates = { ...LIST, phase: { kind: "ready", version: "1.3.0" } };
  await press("Обновить сейчас");
  await vi.waitFor(() => expect(asked("updates_stop").length).toBe(1));
  expect(asked("updates_apply")).toEqual([]);
});

test("неудачная загрузка объясняется, а программа остаётся прежней", async () => {
  await show(<Home />);
  answers.updates = { ...LIST, phase: { kind: "trouble", text: "Подпись обновления не сошлась" } };
  await press("Обновить сейчас");
  expect(text()).toContain("Подпись обновления не сошлась");
  expect(asked("updates_apply")).toEqual([]);
});

test("возврат на прежнюю версию сначала переспрашивает", async () => {
  await show(<HistoryDialog updates={LIST} look={() => {}} onClose={() => {}} />);
  expect(text()).toContain("Проверенная (Stable)");
  const back = [...box.querySelectorAll("li")].map((li) => li.querySelector<HTMLButtonElement>(".acts .button"));
  expect(back.map((b) => b?.textContent)).toEqual(["Установить", undefined, "Вернуться", "Вернуться"]);
  expect(back[3]!.disabled).toBe(true); // не прочитает нынешние презентации
  await act(async () => back[2]!.click());
  expect(text()).toContain("Вы действительно хотите вернуться на версию 1.1.5?");
  expect(asked("updates_get")).toEqual([]);
  await press("Вернуться");
  expect(asked("updates_get")).toEqual([{ version: "1.1.5" }]);
});

test("пока прежняя версия готовится, окно говорит о возврате, а не об установке", async () => {
  await show(<HistoryDialog updates={LIST} look={() => {}} onClose={() => {}} />);
  await act(async () => [...box.querySelectorAll("li")][2]!.querySelector<HTMLButtonElement>(".acts .button")!.click());
  await press("Вернуться");
  // Каждый ответ окна приносит новые строки, а не те же самые.
  const later = { ...structuredClone(LIST), phase: { kind: "getting", version: "1.1.5", done: 1, total: 2, checking: false } } as Updates;
  await show(<HistoryDialog updates={later} look={() => {}} onClose={() => {}} />);
  expect(text()).toContain("Вернуться на версию 1.1.5?");
});

test("настройки честно говорят, что останется после удаления программы", async () => {
  await show(<SettingsDialog status={STATUS} updates={LIST} look={() => {}} onChange={() => {}} onUpdate={() => {}} onHistory={() => {}} onClose={() => {}} />);
  // Модель, настройки и прежние версии удаление убирает, если человек поставил галочки: installer/setup.nsi.
  expect(text()).toContain("При удалении программы презентации, записи и картинки тоже остаются, а про остальное она спросит.");
});

test("в настройках сказано, кто создал программу, а страницу проекта открывает обычный браузер", async () => {
  await show(<SettingsDialog status={STATUS} updates={LIST} look={() => {}} onChange={() => {}} onUpdate={() => {}} onHistory={() => {}} onClose={() => {}} />);
  expect(text()).toContain("Создатель проекта — ElPsy77");
  await press("Страница проекта на GitHub"); // само окно на чужой адрес не перейдёт, поэтому просит систему
  expect(asked("open_folder")).toEqual([{ name: "project" }]);
});

test("крестик сохраняет правки и закрывает программу", async () => {
  const saved: unknown[] = [];
  api.save = (async (_id: string, p: { title: string }) => { saved.push(p.title); return { rev: 2, updatedAt: "" }; }) as never;
  useEditor.getState().open({ ...newProject("Проба"), id: "p1" });
  useEditor.getState().edit((p) => void (p.title = "Правка перед закрытием"));
  await show(<DesktopHost />);
  await act(async () => window.skalaClose!());
  await vi.waitFor(() => expect(asked("quit").length).toBe(1));
  expect(calls[0]![0]).toBe("closing");
  expect(saved).toEqual(["Правка перед закрытием"]);
});

test("крестик сразу после правки в наборе песен: последние буквы записаны", async () => {
  useSet.getState().open("p1");
  const id = useSet.getState().addText("Утро встаёт над горой");
  useSet.getState().draft(id, { title: "Песня рассвета", accepted: [], order: [{ id: "o", part: "p" }], parts: [{ id: "p", kind: "verse", text: "Утро встаёт над рекой" }] });
  let kept = "";
  answers.quit = () => void (kept = localStorage.getItem(setKey("p1")) ?? "");
  await show(<DesktopHost />);
  await act(async () => window.skalaClose!());
  await vi.waitFor(() => expect(asked("quit").length).toBe(1));
  expect(kept).toContain("Утро встаёт над рекой");
  delete answers.quit;
  useSet.getState().close();
});

test("во время показа крестик не гасит экран зала без вопроса", async () => {
  await show(<DesktopHost />);
  act(() => useDoing.setState({ show: true }));
  await act(async () => window.skalaClose!());
  expect(text()).toContain("слайды пропадут с экрана зала");
  await press("Не закрывать");
  expect(asked("quit")).toEqual([]);
  act(() => useDoing.setState({ show: false }));
});

test("крестик спрашивает, пока программа слушает песни, даже если их экран уже закрыт", async () => {
  api.status = async () => ({ ...STATUS, busy: true });
  await show(<DesktopHost />);
  await act(async () => window.skalaClose!());
  expect(text()).toContain("Программа слушает песню");
  expect(asked("quit")).toEqual([]);
  await press("Всё равно закрыть");
  await vi.waitFor(() => expect(asked("quit").length).toBe(1));
});

test("сервер не отвечает: крестик всё равно закрывает программу", async () => {
  api.status = () => new Promise(() => {});
  await show(<DesktopHost />);
  await act(async () => window.skalaClose!());
  expect(calls[0]![0]).toBe("closing"); // окно узнаёт, что страница жива, раньше, чем ответит сервер
  await vi.waitFor(() => expect(asked("quit").length).toBe(1), 3000);
});

test("файл сохраняется туда, куда указал человек, с русским именем", async () => {
  vi.stubGlobal("fetch", async () => new Response("данные", { headers: { "content-disposition": "attachment; filename*=UTF-8''%D0%9F%D0%B5%D1%81%D0%BD%D1%8F.pptx" } }));
  answers.save_file = "Песня.pptx";
  expect(await download("/api/export/pptx", {})).toBe("Песня.pptx");
  const [, body, options] = calls.find(([c]) => c === "save_file")!;
  expect(new TextDecoder().decode(body as Uint8Array)).toBe("данные");
  expect(options).toEqual({ headers: { name: "%D0%9F%D0%B5%D1%81%D0%BD%D1%8F.pptx" } });
  answers.save_file = null;
  expect(await download("/api/export/pptx", {})).toBeNull();
  vi.unstubAllGlobals();
});

test("зал открывает само окно, сразу на втором экране", () => {
  expect(openHall("p1")).toBe(true);
  expect(asked("open_hall")).toEqual([{ id: "p1", whole: true }]);
});

test("новости о версиях понятны без технических слов", () => {
  expect(newsText({ from: "1.2.0", to: "1.3.0", outcome: "updated" })).toBe("Программа обновлена до версии 1.3.0");
  expect(newsText({ from: "1.2.0", to: "1.3.0", outcome: "failed", why: "она так и не открылась" })).toBe("Версия 1.3.0 не заработала: она так и не открылась. Осталась прежняя, 1.2.0. Презентации на месте.");
});

test("первый запуск: модель скачивается кнопкой, ход виден, готовность проверяется сама", async () => {
  vi.useFakeTimers();
  const ready = vi.fn();
  const status = { ...STATUS, asr: { ready: false, device: null, canSeparate: false, trouble: "model" as const } };
  await show(<ModelNotice status={status} onReady={ready} />);
  api.startSetup = vi.fn(async () => ({ ...SETUP, work: { what: "model" as const, title: "часть 3", done: 312_000_000, total: 870_712_043 } }));
  await act(async () => box.querySelector<HTMLButtonElement>(".supply button")!.click());
  expect(api.startSetup).toHaveBeenCalledWith("model");
  expect(text()).toContain("Скачиваю: 312 МБ из 871 МБ");
  expect(ready).not.toHaveBeenCalled();
  api.setup = async () => ({ ...SETUP, model: { ready: true, left: 0 } });
  await act(async () => vi.advanceTimersByTimeAsync(600));
  expect(ready).toHaveBeenCalledTimes(1);
  vi.useRealTimers();
});

test("с телефона модель не скачивают: это дело компьютера", async () => {
  api.setup = vi.fn(async () => SETUP);
  await show(<ModelNotice status={{ ...STATUS, remote: true, asr: { ready: false, device: null, canSeparate: false, trouble: "model" } }} onReady={() => {}} />);
  expect(box.querySelector("button")).toBeNull();
  expect(api.setup).not.toHaveBeenCalled();
});
