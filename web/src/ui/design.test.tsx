// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parseLyrics } from "../core/lyrics";
import { flatten, newProject, songFromDraft } from "../core/project";
import { api } from "../state/api";
import { deckOf, useEditor } from "../state/editor";
import { DesignPanel } from "./DesignPanel";
import { fontsOf, imagesOf } from "./Show";

vi.mock("../state/fonts", () => ({ measure: (t: string) => t.length * 40, cssFamily: (f: string) => f, useFonts: () => 0 }));
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const box = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(async () => {
  localStorage.clear();
  document.body.replaceChildren(box);
  Object.assign(api, { fonts: async () => [] });
  const p = { ...newProject("Служение"), id: "p1" };
  for (const t of ["Первая\n\nРаз\n\nДва", "Вторая\n\nТри\n\nЧетыре"]) p.songs.push(songFromDraft(parseLyrics(t), p));
  useEditor.getState().open(p);
  root = createRoot(box);
  await act(async () => root.render(<DesignPanel />));
});
afterEach(() => act(() => root.unmount()));

const project = () => useEditor.getState().project!;
const scope = (name: string) => act(async () => [...box.querySelectorAll<HTMLInputElement>(".segmented input")].find((i) => i.parentElement!.textContent === name)!.click());
const press = (name: string) => act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent.endsWith(name))!.click());
const kinds = () => flatten(project()).flatMap((s) => (s.type === "lyrics" ? [`${s.songTitle}: ${{ ...project().style, ...s.style }.background.kind}`] : []));

test("вид одной песни не трогает другие, и его можно вернуть к общему", async () => {
  await scope("Эта песня");
  await press("Закат над Скалой");
  expect(kinds()).toEqual(["Первая: sunset", "Первая: sunset", "Вторая: rock", "Вторая: rock"]);
  expect(project().style.background.kind).toBe("rock");
  expect(box.textContent).toContain("У песни свой вид");
  await press("Вернуть общий");
  expect(kinds().filter((k) => k.includes("sunset"))).toEqual([]);
  expect(project().songs[0]).not.toHaveProperty("style");
});

test("«Сделать всё одинаковым» снимает и виды песен, и виды слайдов", async () => {
  await scope("Эта песня");
  await press("Закат над Скалой");
  await act(async () => useEditor.getState().select(deckOf(project()).at(-2)!.key));
  await scope("Этот слайд");
  await press("Закат над Скалой");
  expect(kinds()).toEqual(["Первая: sunset", "Первая: sunset", "Вторая: rock", "Вторая: sunset"]);
  await scope("Вся презентация");
  expect(box.textContent!.replaceAll("\u00a0", " ")).toContain("Свой вид у 1 песни и 1 слайда");
  await press("Сделать всё одинаковым");
  expect(kinds().filter((k) => k.includes("sunset"))).toEqual([]);
});

test("шрифты и фоны песен загружаются до показа вместе с общими", () => {
  const p = structuredClone(project());
  p.songs[1]!.style = { font: "Oswald", background: { kind: "image", image: "a".repeat(24), color: "#000000", dim: 0 } };
  expect(fontsOf(p)).toEqual(["Arial", "Oswald"]);
  expect(imagesOf(p)).toEqual(["a".repeat(24)]);
});
