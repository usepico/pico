import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as HtmlPlay from "effect/ui/html/testing/HtmlPlay";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as TestHost from "effect/ui/testing/TestHost";
import { FrontEnd } from "@usepico/ui-desktop/front-end";
import { Shell } from "@usepico/ui-desktop/view";
import { type OpenRequest, shownTabs } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

const deviceDb = deviceDbAt();

const problem = "could not find a home: pass --home <dir> or set PICO_HOME";

const line = Locator.className("pico-connection-line");

describe("Shell", () => {
  it.effect(
    "shows a line while the connection is not up, with why it is disconnected, and none while connected",
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Shell, {});
        s.expect(line)
          .toHaveText("Connecting…")
          .loaded("connection", { _tag: "Connecting" })
          .expect(line)
          .toHaveText("Connecting…")
          .loaded("connection", { _tag: "Connected", port: 51234 })
          .expect(line)
          .toBeAbsent()
          .loaded("connection", { _tag: "Disconnected", reason: "pico/server stopped" })
          .expect(line)
          .toHaveText("Disconnected: pico/server stopped")
          .expect(line)
          .toHaveAttribute("title", "Disconnected: pico/server stopped")
          .loaded("connection", { _tag: "Connected" })
          .expect(line)
          .toBeAbsent();
      }),
  );
});

describe("the window over the front-end service", () => {
  it.effect("says why it is disconnected when pico has no home", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Shell, {});
      yield* play.expect(line).toHaveText(`Disconnected: ${problem}`);
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          FrontEnd({
            launch: { _tag: "NoHome", problem },
            origin: "http://127.0.0.1:1",
            store: deviceDb,
            content: { id: "aaaaaaaaaaaa", plugins: [] },
            importEntry: () => Effect.fail("this test imports no plugin"),
            reload: () => {},
            requests: Effect.runSync(Queue.unbounded<OpenRequest>()),
            tabs: Effect.runSync(shownTabs),
          }),
          deviceDb,
        ).pipe(Layer.provideMerge(TestHost.layer())),
      ),
    ),
  );
});
