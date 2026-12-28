// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, type ProjectCard, type Status } from "../state/api";
import { Home } from "./Home";

vi.mock("../state/fonts", () => ({ measure: (t: string) => t.length * 40, cssFamily: (f: string) => f, useFonts: () => 0 }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const STATUS: Status = { app: "skala-slides", version: "1.3.0", remote: false, busy: false, home: "C:\\Users\\я\\SkalaSlides", asr: { ready: true, device: "cpu", canSeparate: true, trouble: null } };
const card = (id: string, title: string): ProjectCard => ({ id, title, createdAt: "", updatedAt: "2026-12-27T10:00:00Z", songs: [], slideCount: null, cover: null });

const box = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  localStorage.clear();
  document.body.replaceChildren(box);
  HTMLElement.prototype.showPopover ??= () => {};
  HTMLElement.prototype.hidePopover ??= () => {};
  Object.assign(api, { status: async () => STATUS, projects: async () => [], damaged: async () => [] });
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

const show = () => act(async () => root.render(<Home />));
const button = (name: string) => [...box.querySelectorAll("button")].find((b) => b.textContent === name || b.getAttribute("aria-label") === name)!;
const press = (name: string) => act(async () => button(name).click());
const text = () => box.textContent!.replaceAll("\u00a0", " ");

test("повреждённая презентация не исчезает молча: её можно вернуть из последней целой копии", async () => {
  let cards: ProjectCard[] = [];
  const repair = vi.fn(async () => { cards = [card("b1", "Воскресенье")]; });
  Object.assign(api, { projects: async () => cards, damaged: async () => (cards.length ? [] : [{ id: "b1", title: "Воскресенье", savedAt: "2026-12-26T09:30:00Z" }]), repair });
  await show();
  expect(text()).toContain("Файл презентации «Воскресенье» повреждён");
  await press("Вернуть из копии");
  expect(repair.mock.calls).toEqual([["b1"]]);
  expect(text()).not.toContain("повреждён");
  expect(box.querySelectorAll(".card")).toHaveLength(1);
});

test("копии нет: программа говорит об этом честно и ничего не обещает", async () => {
  const remove = vi.fn(async () => {});
  Object.assign(api, { damaged: async () => (remove.mock.calls.length ? [] : [{ id: "b1", title: "", savedAt: null }]), remove });
  await show();
  expect(text()).toContain("целой копии у неё нет");
  expect(button("Вернуть из копии")).toBeUndefined();
  await press("Убрать в корзину");
  expect(remove.mock.calls).toEqual([["b1"]]);
  expect(text()).not.toContain("повреждён");
});

test("не удалось узнать о повреждённых: список презентаций это не портит", async () => {
  Object.assign(api, { projects: async () => [card("a1", "Утро")], damaged: async () => Promise.reject(new Error("нет ответа")) });
  await show();
  expect(box.querySelectorAll(".card")).toHaveLength(1);
  expect(box.querySelector("[role=alert]")).toBeNull();
});

test("в браузере страница проекта в настройках это обычная ссылка", async () => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  Object.assign(api, { setup: async () => ({ model: { ready: true, left: 0 }, gpu: null, work: null, problem: "", note: "" }) });
  await show();
  await press("Настройки");
  expect(text()).toContain("Создатель проекта — ElPsy77");
  const link = [...box.querySelectorAll("a")].find((a) => a.textContent === "Страница проекта на GitHub")!;
  expect([link.href, link.target]).toEqual(["https://github.com/ElPsy77/skala-slides", "_blank"]);
});
