import { expect, it } from "@effect/vitest";
import automationUi from "@usepico/automation-ui/ui";
import { Automations } from "@usepico/automation-ui/api";

it("offers the list of automations as a sidebar and in the + menu, and no page that needs props", () => {
  expect(automationUi.sidebars).toStrictEqual([Automations]);
  expect(automationUi.tabs).toStrictEqual([Automations]);
});
