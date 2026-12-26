import { beforeEach, expect, test, vi } from "vitest";
import { toast, useToasts } from "./toasts";

const texts = () => useToasts.getState().list.map((t) => t.text);
beforeEach(() => {
  vi.useFakeTimers();
  useToasts.setState({ list: [] });
});

test("новое сообщение сменяет прежнее, но не ошибку и не то, где есть кнопка", () => {
  toast("Готово: 4 слайда");
  toast("Сохранено");
  expect(texts()).toEqual(["Сохранено"]);
  toast("Слайд удалён", { action: { label: "Вернуть", run: () => {} } });
  toast("Нет места на диске", { tone: "error" });
  toast("Название изменено");
  expect(texts()).toEqual(["Слайд удалён", "Нет места на диске", "Название изменено"]);
});
test("сообщение уходит само", () => {
  toast("Сохранено");
  vi.advanceTimersByTime(4000);
  expect(texts()).toEqual([]);
});
