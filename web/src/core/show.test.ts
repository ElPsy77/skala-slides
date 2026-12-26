import { describe, expect, test } from "vitest";
import { press, reduce, viewFor, type Show } from "./show";

const at = (index: number, black = false): Show => ({ index, black });
const key = (k: string, code = "", more = {}) => ({ key: k, code, ctrlKey: false, metaKey: false, altKey: false, ...more });

describe("ход показа", () => {
  test("не выходит за края", () => {
    expect(reduce(at(0), { type: "go", by: -1 }, 5)).toEqual(at(0));
    expect(reduce(at(4), { type: "go", by: 1 }, 5)).toEqual(at(4));
    expect(reduce(at(1), { type: "to", index: 40 }, 5)).toEqual(at(4));
  });
  test("чёрный экран включается и выключается, слайд остаётся на месте", () => {
    const dark = reduce(at(2), { type: "black" }, 5);
    expect(dark).toEqual(at(2, true));
    expect(reduce(dark, { type: "black" }, 5)).toEqual(at(2));
  });
  test("следующий слайд снимает чёрный экран", () => {
    expect(reduce(at(2, true), { type: "go", by: 1 }, 5)).toEqual(at(3));
  });
  test("слайдов стало меньше — остаёмся на последнем", () => {
    expect(reduce(at(9), { type: "go", by: 0 }, 5)).toEqual(at(4));
  });
});

describe("клавиши", () => {
  const command = (k: string, code = "") => press("", key(k, code)).command;
  test("вперёд", () => {
    for (const k of ["ArrowRight", "ArrowDown", "PageDown", " ", "Enter"]) expect(command(k)).toEqual({ type: "go", by: 1 });
  });
  test("назад", () => {
    for (const k of ["ArrowLeft", "ArrowUp", "PageUp", "Backspace"]) expect(command(k)).toEqual({ type: "go", by: -1 });
  });
  test("чёрный экран работает и в русской раскладке", () => {
    expect(command("и", "KeyB")).toEqual({ type: "black" });
    expect(command("b", "KeyB")).toEqual({ type: "black" });
    expect(command("ю", "Period")).toEqual({ type: "black" });
  });
  test("края и выход", () => {
    expect(command("Home")).toEqual({ type: "to", index: 0 });
    expect(command("End")).toEqual({ type: "to", index: Infinity });
    expect(command("Escape")).toEqual({ type: "end" });
  });
  test("номер слайда и Enter", () => {
    const one = press("", key("1"));
    const two = press(one.digits, key("2"));
    expect(two).toEqual({ digits: "12" });
    expect(press(two.digits, key("Enter"))).toEqual({ digits: "", command: { type: "to", index: 11 } });
    expect(press("12", key("ArrowRight"))).toEqual({ digits: "", command: { type: "go", by: 1 } });
  });
  test("сочетания браузера не трогаем", () => {
    expect(press("", key("b", "KeyB", { ctrlKey: true })).command).toBeUndefined();
    expect(press("", key("ArrowLeft", "", { altKey: true })).command).toBeUndefined();
  });
});

describe("кадр под экран", () => {
  test("обычные экраны", () => {
    expect(viewFor(1920, 1080)).toEqual({ width: 1920, height: 1080 });
    expect(viewFor(1280, 800)).toEqual({ width: 1920, height: 1200 });
    expect(viewFor(1024, 768)).toEqual({ width: 1920, height: 1440 });
  });
  test("широкий экран не сплющивает текст", () => {
    expect(viewFor(2560, 1080)).toEqual({ width: 2560, height: 1080 });
  });
  test("телефон", () => {
    expect(viewFor(390, 844)).toEqual({ width: 1080, height: 2337 });
  });
  test("размер ещё неизвестен", () => {
    expect(viewFor(0, 0)).toEqual({ width: 1920, height: 1080 });
  });
});
