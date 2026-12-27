// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parseLyrics } from "../core/lyrics";
import { newProject, songFromDraft } from "../core/project";
import { useToasts } from "../state/toasts";
import { DeskHost } from "./Operator";

vi.mock("../state/fonts", () => ({ measure: (t: string) => t.length * 40, cssFamily: (f: string) => f, useFonts: () => 0 }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const p = { ...newProject("Проба"), id: "p1" };
p.songs.push(songFromDraft(parseLyrics("1 куплет:\nРаз\n\n2 куплет:\nДва\n\n3 куплет:\nТри"), p));
const box = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", class { postMessage() {} close() {} });
  // Как в новых браузерах: прокрутка возвращает Promise.
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as never;
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

const key = (k: string) => act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k, cancelable: true })));
const current = () => box.querySelector('[aria-current="true"]')?.textContent;

test("пульт листает слайды и сообщает, где остановились", () => {
  const ended = vi.fn();
  act(() => root.render(<DeskHost project={p} start={0} onEnd={ended} />));
  expect(current()).toBe("1Логотип");
  key("ArrowRight");
  key("ArrowRight");
  expect(current()).toContain("Два");
  expect(box.textContent).toContain("3 из 5");
  key("Escape");
  expect(ended).toHaveBeenCalledWith(2);
});

test("проектор отключился посреди показа: пульт говорит об этом, а показ не теряет место", () => {
  const ended = vi.fn();
  act(() => root.render(<DeskHost project={p} start={0} onEnd={ended} />));
  key("ArrowRight");
  act(() => window.skalaHallLost!());
  expect(useToasts.getState().list.at(-1)!.text).toContain("Проектор отключился");
  expect(current()).toContain("Раз");
  expect(ended).not.toHaveBeenCalled();
});
