import { expect, test } from "vitest";
import { landing } from "./drop";

test("место считается без перетащенного", () => {
  // [a b c d], тащим b
  expect(landing(1, 3, true)).toBe(3); // после d
  expect(landing(1, 3, false)).toBe(2); // перед d
  expect(landing(1, 0, false)).toBe(0); // перед a
  expect(landing(3, 0, true)).toBe(1); // d после a
});
test("на своё же место — ничего не меняется", () => {
  for (const [over, after] of [[1, true], [1, false], [0, true], [2, false]] as const) expect(landing(1, over, after)).toBeNull();
});
test("из другого списка", () => {
  expect(landing(null, 2, false)).toBe(2);
  expect(landing(null, 2, true)).toBe(3);
});
