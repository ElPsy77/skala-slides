// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { parseLyrics } from "../core/lyrics";
import { newProject, setLines, songFromDraft } from "../core/project";
import { deckOf, draftKey, settled, useEditor } from "./editor";

const p = { ...newProject("Проба"), id: "abc123", rev: 1 };
p.songs.push(songFromDraft(parseLyrics("Раз\n\nДва\nДва"), p));
const first = () => deckOf(useEditor.getState().project!)[1]!;
const write = (text: string) => {
  const s = first();
  if (s.type === "lyrics") useEditor.getState().edit((d) => setLines(d, { song: s.songId, part: s.partId, slide: s.slideId }, [text]), "text");
};
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const settle = () => vi.advanceTimersByTimeAsync(5000);
/** Что ушло на диск: номер версии, вкладка, какое по счёту сохранение и первая строка песни. */
const sent = () =>
  server.mock.calls.filter((c) => c[1]?.method === "PUT").map(([url, init]) => {
    const q = new URL(url, "http://x").searchParams;
    return { rev: Number(q.get("rev")), keep: q.has("keep"), by: q.get("by"), turn: Number(q.get("turn")), line: JSON.parse(String(init!.body)).songs[0].parts[0].slides[0].lines[0] as string };
  });
/** Ответ сервера, который придёт, только когда скажем. */
const slow = () => {
  let release = () => {};
  server.mockImplementationOnce(() => new Promise((ok) => (release = () => ok(answer(200, { rev: 2, updatedAt: "x" })))));
  return () => release();
};

let server: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  server = vi.fn(async (_url: string, _init?: RequestInit) => answer(200, { rev: 2, updatedAt: "2026-12-26T10:00:00Z" }));
  vi.stubGlobal("fetch", server);
  useEditor.getState().open(structuredClone(p));
});
afterEach(() => {
  useEditor.getState().close();
  vi.useRealTimers();
});

describe("автосохранение", () => {
  test("несколько правок подряд уходят одним запросом с номером версии", async () => {
    write("С");
    write("Свят");
    expect(useEditor.getState().saving).toBe("dirty");
    await settle();
    expect(server).toHaveBeenCalledTimes(1);
    const [url, init] = server.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/^\/api\/projects\/abc123\?/);
    expect(sent()).toMatchObject([{ rev: 1, keep: false }]);
    const body = JSON.parse(String(init.body));
    expect(body.songs[0].parts[0].slides[0].lines).toEqual(["Свят"]);
    expect(body.slideCount).toBe(deckOf(useEditor.getState().project!).length);
    expect(useEditor.getState()).toMatchObject({ saving: "saved", project: { rev: 2 } });
  });
  test("правка во время сохранения уходит следом, уже с новой версией", async () => {
    const release = slow();
    write("Раз");
    await vi.advanceTimersByTimeAsync(1000);
    write("Раз и два");
    release();
    await settle();
    expect(sent().map((x) => x.rev)).toEqual([1, 2]);
    expect(useEditor.getState().saving).toBe("saved");
  });
  test("ушли со страницы, пока сохранение в пути: новая правка уходит следом, и порядок ясен", async () => {
    const release = slow();
    write("Раз");
    await vi.advanceTimersByTimeAsync(1000);
    write("Раз и два");
    useEditor.getState().close();
    const [a, b] = sent();
    expect([a!.line, b!.line]).toEqual(["Раз", "Раз и два"]);
    expect(b!.by).toBe(a!.by);
    expect(b!.turn).toBeGreaterThan(a!.turn);
    // Открывать презентацию снова можно, только когда на диске оказались обе правки.
    let ready = false;
    void settled().then(() => (ready = true));
    await vi.advanceTimersByTimeAsync(10);
    expect(ready).toBe(false);
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(ready).toBe(true);
    expect(localStorage.getItem(draftKey("abc123"))).toBeNull();
  });
  test("закрыли вкладку во время сохранения: последняя правка отправлена и лежит в черновике", async () => {
    slow();
    write("Раз");
    await vi.advanceTimersByTimeAsync(1000);
    expect(useEditor.getState().saving).toBe("saving");
    window.dispatchEvent(new Event("pagehide"));
    expect(sent().map((x) => x.line)).toEqual(["Раз", "Раз"]);
    expect(server.mock.calls.at(-1)![1]).toMatchObject({ keepalive: true });
    expect(localStorage.getItem(draftKey("abc123"))).toContain("Раз");
  });
  test("большая презентация уходит обычным запросом: досылку больше 64 КБ браузер отбрасывает", () => {
    useEditor.getState().edit((d) => void (d.title = "я".repeat(35_000))); // 35 тысяч букв, но 70 КБ
    window.dispatchEvent(new Event("pagehide"));
    expect(server.mock.calls.at(-1)![1]).toMatchObject({ method: "PUT", keepalive: false });
  });
  test("зависшее сохранение прежней презентации не держит новую", async () => {
    slow();
    write("Первая");
    await vi.advanceTimersByTimeAsync(1000);
    useEditor.getState().close();
    useEditor.getState().open({ ...structuredClone(p), id: "def456" });
    write("Вторая");
    await settle();
    expect(useEditor.getState()).toMatchObject({ saving: "saved", project: { id: "def456", rev: 2 } });
  });
  test("сервер замолчал посреди сохранения: ждём недолго и отправляем ещё раз", async () => {
    const limit = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(limit.signal);
    server.mockImplementationOnce((_url, init) => new Promise((_ok, no) => init!.signal!.addEventListener("abort", () => no(new DOMException("", "TimeoutError")))));
    write("Раз");
    await vi.advanceTimersByTimeAsync(1000);
    expect(useEditor.getState().saving).toBe("saving");
    limit.abort();
    await vi.advanceTimersByTimeAsync(10);
    expect(useEditor.getState().saving).toBe("offline");
    await settle();
    expect(useEditor.getState().saving).toBe("saved");
    const [a, b] = sent();
    expect(b).toMatchObject({ rev: a!.rev, by: a!.by, line: "Раз" });
    expect(b!.turn).toBeGreaterThan(a!.turn);
  });
  test("сервер выключен: правка лежит в браузере и сохраняется, когда он вернётся", async () => {
    server.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    write("Не теряйся");
    await vi.advanceTimersByTimeAsync(1000);
    expect(useEditor.getState().saving).toBe("offline");
    expect(localStorage.getItem(draftKey("abc123"))).toContain("Не теряйся");
    await settle();
    expect(useEditor.getState().saving).toBe("saved");
    expect(localStorage.getItem(draftKey("abc123"))).toBeNull();
  });
  test("чужая правка в другом окне не затирается молча", async () => {
    const other = { ...structuredClone(p), rev: 7, title: "Другая" };
    server.mockImplementationOnce(async () => answer(409, { error: "Конфликт", current: other }));
    write("Моё");
    await settle();
    expect(useEditor.getState().saving).toBe("conflict");
    expect(server).toHaveBeenCalledTimes(1);
    useEditor.getState().resolve("mine");
    await settle();
    // keep: чужая версия уйдёт в «Прежние версии», а не пропадёт.
    expect(sent()[1]).toMatchObject({ rev: 7, keep: true });
    write("Дальше");
    await settle();
    expect(sent()[2]).toMatchObject({ keep: false });
  });
});

test("«сохранить сейчас» ждёт, пока всё окажется на диске", async () => {
  write("Перед скачиванием");
  const done = useEditor.getState().saveNow();
  await vi.advanceTimersByTimeAsync(10);
  expect(await done).toBe(true);
  expect(server).toHaveBeenCalledTimes(1);
  server.mockRejectedValue(new TypeError("Failed to fetch"));
  write("Без связи");
  const failed = useEditor.getState().saveNow();
  await vi.advanceTimersByTimeAsync(10);
  expect(await failed).toBe(false);
});

describe("отмена", () => {
  test("возвращает текст, но не откатывает номер версии", async () => {
    write("Новое");
    await settle();
    useEditor.getState().undo();
    expect(first()).toMatchObject({ lines: ["Раз"] });
    expect(useEditor.getState().project!.rev).toBe(2);
    useEditor.getState().redo();
    expect(first()).toMatchObject({ lines: ["Новое"] });
  });
});

describe("открытие", () => {
  const draft = (rev: number, title: string) => localStorage.setItem(draftKey("abc123"), JSON.stringify({ rev, project: { ...structuredClone(p), title } }));
  const load = (rev: number, title = "Проба") => useEditor.getState().load({ ...structuredClone(p), rev, title });
  test("несохранённые правки возвращаются и сохраняются, их можно отменить", async () => {
    draft(4, "Правлю без связи");
    expect(load(4)).toBe("restored");
    expect(useEditor.getState()).toMatchObject({ saving: "dirty", project: { title: "Правлю без связи", rev: 4 } });
    await settle();
    expect(localStorage.getItem(draftKey("abc123"))).toBeNull();
    useEditor.getState().undo();
    expect(useEditor.getState().project!.title).toBe("Проба");
  });
  test("то же самое уже на диске: черновик просто убираем", () => {
    draft(4, "Успело сохраниться");
    expect(load(5, "Успело сохраниться")).toBe("clean");
    expect(useEditor.getState()).toMatchObject({ saving: "saved", project: { rev: 5 } });
    expect(localStorage.getItem(draftKey("abc123"))).toBeNull();
  });
  test("на диске прежнее сохранение той же вкладки: черновик новее, спорить не о чем", async () => {
    localStorage.setItem(draftKey("abc123"), JSON.stringify({ rev: 4, by: "вкладка", project: { ...structuredClone(p), title: "Последняя правка" } }));
    expect(useEditor.getState().load({ ...structuredClone(p), rev: 5, title: "Предыдущая" }, "вкладка")).toBe("restored");
    expect(useEditor.getState()).toMatchObject({ saving: "dirty", project: { title: "Последняя правка", rev: 5 } });
    await settle();
    expect(sent()[0]).toMatchObject({ rev: 5 });
  });
  test("на диске другая, более новая работа: решает человек", () => {
    draft(4, "Моё");
    expect(load(6, "Чужое")).toBe("conflict");
    expect(useEditor.getState()).toMatchObject({ saving: "conflict", project: { title: "Моё" }, other: { title: "Чужое" } });
    useEditor.getState().resolve("theirs");
    // Своя версия не пропадает: она уходит в историю на диске.
    expect(server.mock.calls.at(-1)).toMatchObject(["/api/projects/abc123/versions", { method: "POST" }]);
    expect(String(server.mock.calls.at(-1)![1]!.body)).toContain("Моё");
    expect(useEditor.getState()).toMatchObject({ saving: "saved", project: { title: "Чужое", rev: 6 } });
  });
});

test("прежняя версия встаёт на место нынешней одним шагом", () => {
  useEditor.getState().replace({ ...structuredClone(p), title: "Вчерашняя", rev: 0, id: "" });
  expect(useEditor.getState().project).toMatchObject({ title: "Вчерашняя", id: "abc123", rev: 1 });
  useEditor.getState().undo();
  expect(useEditor.getState().project!.title).toBe("Проба");
});

test("выбранный слайд исчез — выбирается соседний", () => {
  const deck = deckOf(useEditor.getState().project!);
  useEditor.getState().select(deck[2]!.key);
  useEditor.getState().edit((d) => void d.songs[0]!.order.pop());
  const now = deckOf(useEditor.getState().project!);
  expect(now.map((s) => s.key)).toContain(useEditor.getState().selected);
});
