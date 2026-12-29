import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { matchItems, PaletteSource } from "@usepico/palette-ui/api";
import { AutomationPage, automationsType } from "../api.ts";
import { Overviews } from "./data.ts";
import { pluginOf, shortName } from "./names.ts";

// The automations whose name has the words typed, none for an empty query, so that the box without one does
// not ask pico for them.
export const automationSource = PaletteSource(automationsType).toLayer({
  search: (query) =>
    query.trim() === ""
      ? Stream.make([])
      : Overviews.changes({}).pipe(
          Stream.flatMap((result) =>
            Option.match(AsyncResult.value(result), {
              onNone: () => Stream.empty,
              onSome: Stream.succeed,
            }),
          ),
          Stream.map((overviews) =>
            matchItems(
              query,
              overviews.map(({ automation }) => ({
                id: automation,
                label: shortName(automation),
                detail: pluginOf(automation),
                run: Effect.succeed({
                  feature: AutomationPage[Feature.TypeId].name,
                  props: { automation },
                  where: "reveal" as const,
                }),
              })),
            ),
          ),
        ),
});
