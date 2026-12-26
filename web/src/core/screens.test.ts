import { expect, test } from "vitest";
import { otherScreen } from "./screens";

const laptop = { isInternal: true, isPrimary: true, label: "ноутбук" };
const wall = { isInternal: false, isPrimary: false, label: "проектор" };
const desk = { isInternal: false, isPrimary: true, label: "монитор" };

test("показ уходит на тот экран, где нет редактора", () => {
  expect(otherScreen([laptop, wall], laptop)).toBe(wall);
  expect(otherScreen([wall, desk], wall)).toBe(desk);
});
test("из нескольких чужих экранов выбирается внешний и не главный", () => {
  expect(otherScreen([desk, laptop, wall], laptop)).toBe(wall);
});
test("второго экрана нет", () => {
  expect(otherScreen([laptop], laptop)).toBeNull();
});
