import { expect, it } from "@effect/vitest";
import * as Feature from "effect/ui/Feature";
import { HistoryPage } from "@usepico/history-ui/api";
import historyUi from "@usepico/history-ui/ui";

it("offers the History page in the + menu and the search box, as a tab named History", () => {
  expect(HistoryPage[Feature.TypeId].name).toBe("pico/history-ui/history");
  expect(historyUi.tabs).toStrictEqual([HistoryPage]);
  expect(historyUi.titles).toStrictEqual([{ key: HistoryPage.key, of: "History" }]);
});
