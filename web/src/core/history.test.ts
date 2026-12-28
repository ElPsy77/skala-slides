import { expect, test } from "vitest";
import { History, wholeStep } from "./history";

test("отмена и возврат", () => {
  const h = new History<number>();
  h.push(1, "a", 0);
  h.push(2, "b", 0);
  expect(h.undo(3)).toBe(2);
  expect(h.undo(2)).toBe(1);
  expect(h.undo(1)).toBeUndefined();
  expect(h.redo(1)).toBe(2);
  expect(h.redo(2)).toBe(3);
  expect(h.redo(3)).toBeUndefined();
});
test("набор в одной строке отменяется целиком, пауза начинает новый шаг", () => {
  const h = new History<string>();
  h.push("", "text:1", 0);
  h.push("С", "text:1", 300);
  h.push("Св", "text:1", 600);
  h.push("Свят", "text:1", 5000);
  expect(h.undo("Свят!")).toBe("Свят");
  expect(h.undo("Свят")).toBe("");
});
test("новая правка стирает возврат, длина ограничена", () => {
  const h = new History<number>(3);
  for (let i = 0; i < 5; i++) h.push(i, `k${i}`, i);
  expect(h.undo(5)).toBe(4);
  h.push(9, "z", 9);
  expect(h.canRedo).toBe(false);
  expect([h.undo(10), h.undo(9), h.undo(3), h.undo(2)]).toEqual([9, 3, 2, undefined]);
});
test("правки одной сверки отменяются разом, сколько бы она ни длилась, а чужая правка посередине её делит", () => {
  const h = new History<string>();
  const [first, second] = [wholeStep("первая"), wholeStep("вторая")];
  h.push("до", first, 0);
  h.push("а", first, 60_000);
  h.push("б", first, 600_000);
  h.push("в", second, 600_001);
  expect(h.undo("г")).toBe("в");
  expect(h.undo("в")).toBe("до");
  expect(h.undo("до")).toBeUndefined();
});
