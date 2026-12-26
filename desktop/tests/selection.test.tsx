import { act, renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import { useSelection } from "../src/selection";

const start = (order: string[]) => renderHook(({ order, filter }) => useSelection(order, filter), { initialProps: { order, filter: "a" } });
const all = [..."abcdefgh"];

it("selects ranges in display order, in both directions", () => {
  const { result } = start(all);
  act(() => result.current.toggle("f"));
  act(() => result.current.toggle("c", true));
  expect(result.current.selected.join("")).toBe("cdef");
  act(() => result.current.toggle("d"));
  expect(result.current.selected.join("")).toBe("cef");
  expect(result.current.state).toBe("indeterminate");
});

it("treats shift without a starting point as a single click", () => {
  const { result } = start(all);
  act(() => result.current.toggle("c", true));
  expect(result.current.selected).toEqual(["c"]);
});

it("drops the selection for good when the filter changes", () => {
  const { result, rerender } = start(all);
  act(() => result.current.all());
  expect(result.current.state).toBe(true);
  rerender({ order: ["a", "b"], filter: "b" });
  expect(result.current.selected).toEqual([]);
  rerender({ order: all, filter: "a" });
  expect(result.current.selected).toEqual([]);
  act(() => result.current.toggle("d", true)); // the old starting point is gone too
  expect(result.current.selected).toEqual(["d"]);
});

it("never includes a record that has left the results", () => {
  const { result, rerender } = start(all);
  act(() => result.current.all());
  rerender({ order: ["a", "b", "new"], filter: "a" });
  expect(result.current.selected).toEqual(["a", "b"]);
});
