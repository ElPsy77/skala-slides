// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { parseLyrics } from "../core/lyrics";
import { newProject, songFromDraft } from "../core/project";
import { type Session, useGuest, useHost } from "./session";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

/** Каналы jsdom не умеет: связываем окна сами, как это делает браузер. */
class Channel {
  static all = new Set<Channel>();
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(readonly name: string) {
    Channel.all.add(this);
  }
  postMessage(data: unknown) {
    const copy = structuredClone(data);
    for (const c of Channel.all) if (c !== this && c.name === this.name) c.onmessage?.({ data: copy });
  }
  close() {
    Channel.all.delete(this);
  }
}

const p = { ...newProject("Проба"), id: "p1" };
p.songs.push(songFromDraft(parseLyrics("Раз\n\nДва\n\nТри"), p));
let host: Session;
let guest: ReturnType<typeof useGuest>;
const ended = vi.fn();
function Host() {
  host = useHost(p, 0, ended);
  return null;
}
function Guest() {
  guest = useGuest("p1");
  return null;
}
const mount = (ui: React.ReactNode) => {
  const root = createRoot(document.createElement("div"));
  act(() => root.render(ui));
  return () => act(() => root.unmount());
};

let clean: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", Channel);
  ended.mockClear();
  clean = [mount(<Host />), mount(<Guest />)];
});
afterEach(() => {
  clean.forEach((f) => f());
  Channel.all.clear();
});

test("второе окно получает презентацию и место показа", () => {
  expect(guest).toMatchObject({ show: { index: 0, black: false } });
  expect((guest as Session).deck.length).toBe(host.deck.length);
});
test("команда из второго окна двигает показ в обоих", () => {
  act(() => (guest as Session).send({ type: "go", by: 1 }));
  act(() => (guest as Session).send({ type: "go", by: 1 }));
  expect(host.show.index).toBe(2);
  expect((guest as Session).show.index).toBe(2);
});
test("конец показа сообщает, где остановились", () => {
  act(() => host.send({ type: "to", index: 3 }));
  act(() => (guest as Session).send({ type: "end" }));
  expect(ended).toHaveBeenCalledWith(3);
});
test("главное окно закрылось — второе это знает", () => {
  clean.shift()!();
  expect(guest).toBe("over");
});
