// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { phoneDocument, settled, textOf } from "../../test/document.ts";

// The device database's worker on a phone whose database cannot open.
class FailingWorker extends EventTarget {
  constructor() {
    super();
    queueMicrotask(() =>
      this.dispatchEvent(new MessageEvent("message", { data: ["failed", "no OPFS here"] })),
    );
  }
  postMessage() {}
  terminate() {}
}

it.effect(
  "shows why the app could not start when its device database cannot open",
  () =>
    Effect.gen(function* () {
      phoneDocument();
      Object.assign(globalThis, { Worker: FailingWorker });
      yield* Effect.promise(() => import("@usepico/ui-mobile/page"));
      yield* settled(() => textOf("pages") !== "");
      expect(textOf("pages")).toMatch(
        /^pico could not start: .*the device database could not open: no OPFS here/u,
      );
    }),
  20_000,
);

it.effect(
  "starts the app's own page, which says that it cannot read the hosts while the phone has no native app behind it",
  () =>
    Effect.gen(function* () {
      const registered = phoneDocument();
      yield* Effect.promise(() => import("@usepico/ui-mobile/app-page"));
      yield* settled(() => textOf("hosts") !== "");
      expect(textOf("hosts")).toContain("This phone could not read its hosts");
      expect(registered).toContain("--background");
    }),
  20_000,
);
