import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Feature from "effect/ui/Feature";
import type * as Html from "effect/ui/html/Html";
import { isMod, Tabs } from "@usepico/ui/client";
import { ExecutionPage } from "../api.ts";

export const Where = Schema.Literals(["reuse", "beside"]);

// The place for what a click opens: beside with Mod, else in the place of the tab of its kind. Control+click
// is a right click on a Mac, the one platform where Control is not Mod, and opens nothing.
export const placeOf = (keys: Pick<Html.PointerPayload, "ctrl" | "meta">) => {
  if (isMod(keys)) return "beside" as const;
  return keys.ctrl ? undefined : ("reuse" as const);
};

// A click on an execution takes the place of the execution that is open, and opens beside when none is, so that
// the list it came from stays in view.
export class PlaceExecution extends Command.Service<PlaceExecution>()(
  "pico/automation-ui/PlaceExecution",
  { args: { where: Where }, success: Where },
) {}

// reuse while the current Space has an execution to take the place of, else beside.
export const placeAmongTabs = Effect.gen(function* () {
  const tabs = yield* Tabs;
  const shown = yield* Stream.runHead(tabs.all);
  return Option.exists(shown, ({ near }) =>
    near.some((tab) => tab.feature === ExecutionPage[Feature.TypeId].name),
  )
    ? ("reuse" as const)
    : ("beside" as const);
});

const places = PlaceExecution.toLayer(
  Effect.gen(function* () {
    const tabs = yield* Tabs;
    return ({ where }) =>
      where === "beside"
        ? Effect.succeed(where)
        : placeAmongTabs.pipe(Effect.provideService(Tabs, tabs));
  }),
);

export const commands = Layer.mergeAll(places);
