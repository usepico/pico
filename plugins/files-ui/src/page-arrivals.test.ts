// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import type { Element as DomElement } from "happy-dom";
import { FileView, FilesUi } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { click, disk, found, settled, show } from "../test/page.ts";

const type = "acme/probe/view";
const Probe = FileView(type);

// A view as another author writes it, which draws the number of requests it was given.
const probe = UiPlugin.define(UiPlugin.api("acme/probe", { features: [Probe] as never }), {
  features: Probe.toLayer(
    Html.component({
      name: "Probe",
      props: Probe.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => h.p(`requests ${h.props.arrivals ?? 0}`),
    }),
  ) as never,
  hooks: [FilesUi.offer(type, () => true, { order: 1, lines: true })],
});

const drawn = (element: DomElement) => element.querySelector("p")?.textContent;

describe("FilePage", () => {
  it.effect(
    "gives a view the requests for a line that it has not gone to, and none after the view was away and came back",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        const requests = yield* PubSub.unbounded<unknown>();
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [probe],
          undefined,
          null,
          Stream.fromPubSub(requests),
        );
        yield* settled(() => drawn(element) === "requests 0");
        yield* PubSub.publish(requests, { line: { from: 2, to: 2 } });
        yield* settled(() => drawn(element) === "requests 1");
        yield* world.state("/w/a.txt", { _tag: "Missing" });
        yield* settled(() => element.textContent?.includes("No file here") === true);
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        yield* settled(() => element.textContent?.includes("requests") === true);
        expect(drawn(element)).toBe("requests 0");
        yield* PubSub.publish(requests, { line: { from: 1, to: 1 } });
        yield* settled(() => drawn(element) === "requests 1");
      }),
  );

  it.effect("does not give the requests again when the person picks the view that is shown", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/a.txt", "one\ntwo\n");
      yield* world.state("/w/a.txt", found("/w/a.txt", 8));
      const requests = yield* PubSub.unbounded<unknown>();
      const { element } = yield* show(
        { path: "/w/a.txt" },
        world,
        [probe],
        undefined,
        null,
        Stream.fromPubSub(requests),
      );
      yield* settled(() => drawn(element) === "requests 0");
      yield* PubSub.publish(requests, { line: { from: 2, to: 2 } });
      yield* settled(() => drawn(element) === "requests 1");
      const shown = element.querySelector('[role="radio"][aria-checked="true"]');
      click(shown);
      yield* Effect.yieldNow;
      yield* settled(() => true);
      expect(drawn(element)).toBe("requests 1");
      const other = [...element.querySelectorAll('[role="radio"]')].find((each) => each !== shown);
      click(other);
      yield* settled(() => drawn(element) !== "requests 1");
      expect(drawn(element)).not.toBe("requests 1");
    }),
  );
});
