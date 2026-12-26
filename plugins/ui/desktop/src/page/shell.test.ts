import { describe, expect, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlPlay from "effect/ui/html/testing/HtmlPlay";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as TestHost from "effect/ui/testing/TestHost";
import { probeKey, WriteProbe } from "@usepico/ui-desktop/api";
import { FrontEnd } from "@usepico/ui-desktop/front-end";
import { Shell } from "@usepico/ui-desktop/view";
import { type OpenRequest, shownTabs } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

const deviceDb = deviceDbAt();

const problem = "could not find a home: pass --home <dir> or set PICO_HOME";

const status = HtmlLocator.role("status");
const write = HtmlLocator.role("button", { name: "Write a new probe" });

describe("Shell", () => {
  it.effect("labels each connection state, and says why it is disconnected", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Shell, {});
      s.keepPending("probe")
        .expect(status)
        .toHaveText("Connecting…")
        .loaded("connection", { _tag: "Connecting" })
        .expect(status)
        .toHaveText("Connecting…")
        .loaded("connection", { _tag: "Connected", port: 51234 })
        .expect(status)
        .toHaveText("Connected")
        .expect(Locator.text("pico/server on port 51234"))
        .toExist()
        .loaded("connection", { _tag: "Disconnected", reason: "pico/server stopped" })
        .expect(status)
        .toHaveText("Disconnected")
        .expect(Locator.text("pico/server stopped"))
        .toExist()
        .expect(Locator.text("pico/server on port 51234"))
        .toBeAbsent();
    }),
  );

  it.effect("names no port for a connection that is on none", () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(Shell, {});
      s.keepPending("probe")
        .loaded("connection", { _tag: "Connected" })
        .expect(status)
        .toHaveText("Connected")
        .expect(Locator.text("pico/server on port", { exact: false }))
        .toBeAbsent();
    }),
  );

  it.effect(
    "shows the stored probe or why it cannot be read, and why writing a new one failed",
    () =>
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(Shell, {});
        s.keepPending("connection")
          .loaded("probe", "0badf00d")
          .expect(Locator.text("probe: 0badf00d"))
          .toExist()
          .click(write)
          .fail(WriteProbe, "the disk is full")
          .expect(HtmlLocator.role("alert"))
          .toHaveText("Writing the probe failed: the disk is full");
        const unreadable = yield* HtmlScene.make(Shell, {});
        unreadable
          .keepPending("connection")
          .loadFailed("probe", "the database is locked")
          .expect(Locator.text("probe: unreadable (the database is locked)"))
          .toExist();
      }),
  );
});

describe("the window over the front-end service", () => {
  layer(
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
    { buildPerTest: true },
  )((it) => {
    it.effect(
      "shows the connection state with its reason, and writes a new probe to the device store and shows it",
      () =>
        Effect.gen(function* () {
          const play = yield* HtmlPlay.make(Shell, {});
          yield* play.expect(status).toHaveText("Disconnected");
          yield* play.expect(Locator.text(problem)).toExist();
          yield* play.expect(Locator.text("probe: not set")).toExist();

          yield* play.click(write);
          const store = yield* KeyValueStore.KeyValueStore;
          const written = yield* store.get(probeKey);
          expect(written).toMatch(/^[0-9a-f]{8}$/u);
          yield* play.expect(Locator.text(`probe: ${written}`)).toExist();
        }),
    );
  });
});
