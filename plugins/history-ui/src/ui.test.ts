import { expect, it } from "@effect/vitest";
import * as Feature from "effect/ui/Feature";
import { HistoryPage } from "@usepico/history-ui/api";
import historyUi from "@usepico/history-ui/ui";
import { type Page, WorkspacesUi } from "@usepico/workspaces-ui/api";

it("offers the History page in the + menu and the search box, as a tab named History", () => {
  expect(HistoryPage[Feature.TypeId].name).toBe("pico/history-ui/history");
  expect(historyUi.tabs).toStrictEqual([HistoryPage]);
  expect(historyUi.titles).toStrictEqual([{ key: HistoryPage.key, of: "History" }]);
});

it("adds the History page, with the clock icon, to the pages of the session tree under its own plugin name", () => {
  const run = (value: ReadonlyArray<Page>) =>
    historyUi.hooks.reduce(
      (all, handler) =>
        handler.hook === WorkspacesUi.hooks.pages.name ? (handler.run(all) as typeof all) : all,
      value,
    );
  expect(run([])).toStrictEqual([{ feature: "pico/history-ui/history", icon: "clock" }]);
  expect(run([{ feature: "acme/notes-ui/notes", icon: "x" }])).toStrictEqual([
    { feature: "acme/notes-ui/notes", icon: "x" },
    { feature: "pico/history-ui/history", icon: "clock" },
  ]);
});
