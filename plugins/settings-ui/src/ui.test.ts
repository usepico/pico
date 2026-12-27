import { expect, it } from "@effect/vitest";
import { Settings } from "@usepico/settings-ui/api";
import settingsUi from "@usepico/settings-ui/ui";

it("offers the Settings tab in the + menu, with no sidebar and no page that needs props", () => {
  expect(settingsUi.tabs).toStrictEqual([Settings]);
  expect(settingsUi.sidebars).toStrictEqual([]);
});
