import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { NewTab, type NewTabRequest, PanelId, UiPlugin } from "@usepico/ui/client";
import { newTabIn, type Plugin, pickerOf } from "@usepico/ui-page/front-end";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import {
  bundles,
  deviceStore,
  listing,
  loaded,
  pluginsWith,
  sha256Of,
  textA,
  uiModule,
} from "../../test/plugins.ts";
import { readyPickers } from "./contributions/pickers.ts";

const request: NewTabRequest = {
  panel: PanelId.make("space-1/2"),
  at: { left: 10, top: 20, width: 300, height: 400 },
};

const plugin = (
  name: string,
  { picks, offers }: { readonly picks: string | null; readonly offers: ReadonlyArray<string> },
  ran: Array<string> = [],
  hold: Effect.Effect<boolean> = Effect.succeed(true),
): Extract<Plugin, { readonly _tag: "Loaded" }> => ({
  _tag: "Loaded",
  plugin: name,
  id: "a".repeat(64),
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks: [NewTab.on("final", () => picks)],
  commands: [],
  pickers: readyPickers(
    name,
    UiPlugin.define(UiPlugin.api(name, {}), {
      pickers: offers.map((id) => ({
        id: `${name}/${id}`,
        open: (asked) => Effect.sync(() => void ran.push(`${id} ${asked.panel} ${asked.at.left}`)),
      })),
    }),
    hold,
    Context.empty() as never,
  ),
  presets: [],
  bar: [],
  stylesheet: "",
  hold: Effect.succeed(true),
});

it.effect(
  "the new-tab hook starts as null, and names the picker that the last handler returns",
  () =>
    Effect.gen(function* () {
      expect(yield* newTabIn([])).toBeNull();
      expect(
        yield* newTabIn([
          plugin("acme/a", { picks: "acme/a/box", offers: [] }),
          plugin("acme/b", { picks: null, offers: [] }),
        ]),
      ).toBeNull();
    }),
);

it.effect("a picker is found only while a loaded plugin offers the id the hook names", () =>
  Effect.gen(function* () {
    const mine = plugin("acme/mine", { picks: "acme/mine/box", offers: ["box"] });
    expect(pickerOf([mine], yield* newTabIn([mine]))?.id).toBe("acme/mine/box");
    expect(pickerOf([mine], null)).toBeUndefined();
    const nobody = plugin("acme/lost", { picks: "acme/nobody/box", offers: ["box"] });
    expect(pickerOf([nobody], yield* newTabIn([nobody]))).toBeUndefined();
    const left = plugin("acme/mine", { picks: "acme/mine/box", offers: ["box"] });
    expect(pickerOf([], yield* newTabIn([left]))).toBeUndefined();
    const broken: Plugin = { _tag: "Broken", plugin: "acme/mine", problem: "x", loading: false };
    expect(pickerOf([broken], "acme/mine/box")).toBeUndefined();
  }),
);

it.effect("a handler that throws leaves the hook at null, with a warning naming its plugin", () =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const throws: Plugin = {
      ...plugin("acme/throws", { picks: null, offers: [] }),
      hooks: [
        NewTab.on("final", () => {
          throw new Error("no picker today");
        }),
      ],
    };
    expect(yield* newTabIn([throws]).pipe(Effect.provide(warningsInto(warnings)))).toBeNull();
    expect(warnings.some((line) => line.includes("acme/throws"))).toBe(true);
  }),
);

it.effect("running a picker hands it the request, and does nothing once its plugin has left", () =>
  Effect.gen(function* () {
    const ran: Array<string> = [];
    const here = plugin("acme/mine", { picks: null, offers: ["box"] }, ran);
    yield* pickerOf([here], "acme/mine/box")?.open(request) ?? Effect.die("no picker");
    expect(ran).toStrictEqual(["box space-1/2 10"]);
    const gone = plugin("acme/mine", { picks: null, offers: ["box"] }, ran, Effect.succeed(false));
    yield* pickerOf([gone], "acme/mine/box")?.open(request) ?? Effect.die("no picker");
    expect(ran).toStrictEqual(["box space-1/2 10"]);
  }),
);

it.effect(
  "a loaded plugin's picker runs with the plugin's own services, which give the openers the shell hands on, and a picker that dies is warned about and ends quietly",
  () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* startServer(home, serverDir, []);
      const seen: Array<string> = [];
      const { importBundle } = bundles([], {
        [textA]: uiModule(
          "acme/todo",
          Layer.empty,
          [],
          Stream.empty,
          [],
          [],
          [
            {
              id: "acme/todo/box",
              open: () =>
                Effect.gen(function* () {
                  const { openers } = yield* UiPlugin.Loaded;
                  const [first] = yield* Stream.runHead(openers).pipe(
                    Effect.map((head) => (head._tag === "Some" ? [head.value] : [])),
                  );
                  seen.push(...(first ?? []).map(({ label }) => label));
                }),
            },
            { id: "acme/todo/dies", open: () => Effect.die("no box today") },
          ],
        ),
      });
      const source = listing(importBundle);
      source.set([{ plugin: "acme/todo", text: textA }]);
      const { until, openers } = yield* pluginsWith(serverDir, yield* deviceStore, source.layer);
      const early = yield* until(loaded("acme/todo", sha256Of(textA)));
      yield* pickerOf(early, "acme/todo/box")?.open(request) ?? Effect.die("no picker");
      expect(seen).toStrictEqual([]);
      yield* SubscriptionRef.set(openers, [
        { plugin: "acme/mine", label: "New session", run: () => Effect.void },
      ]);
      const list = yield* until(loaded("acme/todo", sha256Of(textA)));
      yield* pickerOf(list, "acme/todo/box")?.open(request) ?? Effect.die("no picker");
      expect(seen).toStrictEqual(["New session"]);
      const warnings: Array<string> = [];
      yield* (pickerOf(list, "acme/todo/dies")?.open(request) ?? Effect.die("no picker")).pipe(
        Effect.provide(warningsInto(warnings)),
      );
      expect(
        warnings.some((line) => line.includes('acme/todo could not open "acme/todo/dies"')),
      ).toBe(true);
    }).pipe(Effect.scoped),
  30_000,
);
