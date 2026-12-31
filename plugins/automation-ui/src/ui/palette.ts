import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { matchItems, PaletteSource } from "@usepico/palette-ui/api";
import { AutomationPage, automationsType } from "../api.ts";
import { listedAutomations } from "./mention/automation-lookup.ts";

export const automationSource = PaletteSource(automationsType).toLayer({
  search: (query) =>
    query.trim() === ""
      ? Stream.make([])
      : listedAutomations.pipe(
          Stream.map((automations) =>
            matchItems(
              query,
              automations.map(({ id, label, detail }) => ({
                id,
                label,
                detail,
                tab: { feature: AutomationPage[Feature.TypeId].name, props: { automation: id } },
                run: Effect.succeed({
                  feature: AutomationPage[Feature.TypeId].name,
                  props: { automation: id },
                  where: "reveal" as const,
                }),
              })),
            ),
          ),
        ),
});
