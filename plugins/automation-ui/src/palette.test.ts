// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { AutomationPage, automationsType } from "@usepico/automation-ui/api";
import { PaletteSource } from "@usepico/palette-ui/api";
import automationUi from "@usepico/automation-ui/ui";
import { picoDouble, settled } from "../test/automation.ts";

const overview = (automation: string) => ({
  automation,
  crons: [],
  cronsOn: false,
  next: null,
  running: [],
  last: null,
});

it.effect(
  "finds an automation by the words typed, beside its plugin, and opens its page where it is shown; and answers nothing for an empty query",
  () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      const context = yield* Layer.build(pico.layer);
      const source = Option.getOrThrow(Context.getOption(context, PaletteSource(automationsType)));
      const first = (query: string) =>
        Effect.map(Stream.runHead(source.search(query)), Option.getOrUndefined);
      expect(yield* first("")).toStrictEqual([]);
      const found = yield* Effect.forkScoped(first("check"));
      yield* pico.overview([overview("acme/ci/check"), overview("acme/ci/merge")]);
      yield* settled();
      const items = yield* Fiber.join(found);
      expect(
        items?.map(({ id, label, detail, marks }) => [id, label, detail, marks]),
      ).toStrictEqual([["acme/ci/check", "check", "acme/ci", [[0, 5]]]]);
      expect(items?.[0]?.tab).toStrictEqual({
        feature: AutomationPage[Feature.TypeId].name,
        props: { automation: "acme/ci/check" },
      });
      expect(yield* items?.[0]?.run ?? Effect.die("no row")).toStrictEqual({
        feature: AutomationPage[Feature.TypeId].name,
        props: { automation: "acme/ci/check" },
        where: "reveal",
      });
    }).pipe(Effect.scoped),
);

it.effect(
  "says in the words of its page that pico is not connected, while it has no overviews",
  () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      pico.state.connected = false;
      const context = yield* Layer.build(pico.layer);
      const source = Option.getOrThrow(Context.getOption(context, PaletteSource(automationsType)));
      const failed = yield* Effect.forkScoped(Effect.flip(Stream.runHead(source.search("check"))));
      yield* settled();
      expect((yield* Fiber.join(failed)).message).toBe("pico is not connected.");
    }).pipe(Effect.scoped),
);

it.each(["sources", "new-tab"])(
  "lists its group of the %s hook of the search box before the others",
  (hook) => {
    const listed = automationUi.hooks
      .filter((each) => each.hook === `pico/palette-ui/${hook}`)
      .flatMap(
        ({ run }) =>
          run([{ type: "acme/notes/notes", title: "Notes" }]) as ReadonlyArray<{
            type: string;
            title: string;
          }>,
      );
    expect(listed.map(({ type, title }) => [type, title])).toStrictEqual([
      ["pico/automation-ui/automations", "Automations"],
      ["acme/notes/notes", "Notes"],
    ]);
  },
);
