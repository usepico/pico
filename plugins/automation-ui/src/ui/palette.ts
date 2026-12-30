import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { matchItems, PaletteSource } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { AutomationPage, automationsType } from "../api.ts";
import { isAway, notConnected } from "./connection.ts";
import { Overviews, Registry } from "./data.ts";
import { pluginOf, shortName } from "./names.ts";

type Overview = ReadonlyArray<{ readonly automation: string }>;

interface Heard {
  readonly overviews: Overview | null;
  readonly away: boolean;
  readonly failed: string | null;
}

// The overviews the window has, else why it has none: pico is away, or its answer failed. Overviews is
// not saved and sends nothing while pico is away, so the link tells that.
const heard = Stream.merge(
  Registry.changes({}).pipe(Stream.map((link) => ({ _tag: "Link" as const, link }))),
  Overviews.changes({}).pipe(Stream.map((result) => ({ _tag: "Overviews" as const, result }))),
).pipe(
  Stream.scan(
    (): Heard => ({ overviews: null, away: false, failed: null }),
    (state, event): Heard =>
      event._tag === "Link"
        ? { ...state, away: isAway(event.link) }
        : {
            ...state,
            overviews: Option.getOrElse(AsyncResult.value(event.result), () => state.overviews),
            failed: Option.getOrNull(AsyncResult.error(event.result)),
          },
  ),
  Stream.flatMap(({ overviews, away, failed }) =>
    overviews !== null
      ? Stream.succeed(overviews)
      : away || failed !== null
        ? Stream.fail(new UiPlugin.CommandFailed({ message: away ? notConnected : (failed ?? "") }))
        : Stream.empty,
  ),
);

export const automationSource = PaletteSource(automationsType).toLayer({
  search: (query) =>
    query.trim() === ""
      ? Stream.make([])
      : heard.pipe(
          Stream.map((overviews) =>
            matchItems(
              query,
              overviews.map(({ automation }) => ({
                id: automation,
                label: shortName(automation),
                detail: pluginOf(automation),
                tab: { feature: AutomationPage[Feature.TypeId].name, props: { automation } },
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
