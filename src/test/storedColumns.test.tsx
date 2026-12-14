import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { useStoredColumns } from "../lib/useStoredColumns";

afterEach(() => { cleanup(); localStorage.clear(); });
it("restores columns on reopening and keeps different tabs isolated", () => {
  localStorage.setItem("campaigns", '["sales","roi"]');
  localStorage.setItem("ads", '["hookRate"]');
  const read = (key: string): string[] => JSON.parse(localStorage.getItem(key) ?? '["budget"]');
  const view = renderHook(({ name }) => useStoredColumns(name, read), { initialProps: { name: "campaigns" } });
  expect(view.result.current[0]).toEqual(["sales", "roi"]);
  act(() => view.result.current[1](["sales", "profit"]));
  view.rerender({ name: "ads" });
  expect(view.result.current[0]).toEqual(["hookRate"]);
  expect(read("campaigns")).toEqual(["sales", "profit"]);
  view.rerender({ name: "campaigns" });
  expect(view.result.current[0]).toEqual(["sales", "profit"]);
  view.unmount();
  const reopened = renderHook(() => useStoredColumns("campaigns", read));
  expect(reopened.result.current[0]).toEqual(["sales", "profit"]);
});
