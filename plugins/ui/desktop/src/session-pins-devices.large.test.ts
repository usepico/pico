import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { BuiltApp, envWith, openApp, quit, shownOnLinux, type Window } from "../test/electron.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import { failing, FirstParty } from "../test/pico.ts";
import { drawn, idle, idOf, markOf, openWindow, start } from "../test/session-folding.ts";
import { noticeOf, pointerAway, treeOf } from "../test/session-menus.ts";
import { rowOf } from "../test/session-pins.ts";
import { choose, pickFromMenu, pinnedRows, sessionsPinned } from "../test/session-pins.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("Pinned sessions across devices, in the desktop window", (it) => {
  it.effect(
    "agrees again after a window was cut off from pico, waits for the pointer to leave, and says so when a pin fails offline",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 6 }, (_, n) => idOf(n));
        const [a, b, c, d] = ids as [string, string, string, string];
        const world = yield* start(ids, true);
        const proxy = yield* droppingProxy(world.home.home);
        const online = yield* openWindow(world.home.home, yield* tempDir);
        const cut = yield* openWindow(proxy.home, yield* tempDir);
        const disconnected = (state: string) =>
          settled(statusOf(cut), (status) => status === state, "60 seconds");

        yield* proxy.cut;
        yield* disconnected("Disconnected");
        yield* pickFromMenu(online, a, "Pin");
        yield* pickFromMenu(online, b, "Pin");
        yield* pickFromMenu(online, a, "Unpin");
        yield* sessionsPinned(online, [b]);
        yield* idle(cut, 1000);
        expect(yield* pinnedRows(cut)).toStrictEqual([]);

        const before = yield* drawn(cut);
        yield* pickFromMenu(cut, c, "Pin");
        yield* settled(
          noticeOf(cut),
          (text) =>
            /^Could not pin |^pico did not answer, so .* may still have been pinned/u.test(text),
          "30 seconds",
        );
        yield* idle(cut, 1000);
        expect(yield* drawn(cut)).toStrictEqual(before);
        expect(yield* pinnedRows(cut)).toStrictEqual([]);

        yield* pointerAway(cut, treeOf(cut));
        yield* proxy.restore;
        yield* sessionsPinned(cut, [b]);
        yield* sessionsPinned(online, [b]);

        yield* proxy.cut;
        yield* disconnected("Disconnected");
        yield* pickFromMenu(online, d, "Pin");
        yield* sessionsPinned(online, [b, d]);
        const held = yield* drawn(cut);
        yield* promise(() => rowOf(cut, held[0] ?? "").hover());
        yield* proxy.restore;
        yield* disconnected("Connected");
        yield* idle(cut, 2500);
        expect(yield* drawn(cut)).toStrictEqual(held);
        expect(yield* pinnedRows(cut)).toStrictEqual([b]);
        yield* pointerAway(cut, treeOf(cut));
        yield* sessionsPinned(cut, [b, d]);
        yield* quit(online);
        yield* quit(cut);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "brings an archived pinned session back to its place with Undo",
    () =>
      Effect.gen(function* () {
        const ids = Array.from({ length: 5 }, (_, n) => idOf(n));
        const [a, b, c] = [ids[3], ids[0], ids[2]] as [string, string, string];
        const world = yield* start(ids, true);
        const userData = yield* tempDir;
        const window = yield* openWindow(world.home.home, userData);
        for (const session of [a, b, c]) yield* pickFromMenu(window, session, "Pin");
        yield* sessionsPinned(window, [a, b, c]);
        yield* pickFromMenu(window, b, "Archive");
        yield* sessionsPinned(window, [a, c]);
        yield* promise(() => window.page.getByRole("button", { name: "Undo" }).click());
        yield* sessionsPinned(window, [a, b, c]);

        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  const launched = (dir: string, userData: string, home: string, deviceHome: string) =>
    Effect.gen(function* () {
      const window = yield* openApp(dir, {
        userData,
        args: ["--home", home],
        env: { ...envWith(deviceHome), PICO_TEST_FRAMES: "1" },
      });
      yield* shownOnLinux(window);
      return window;
    });

  // Every frame that drew a row, from the first, as its groups with their rows.
  const drawnFrames = (window: Window) =>
    Effect.map(window.pageFrames, (frames) =>
      frames
        .map((run) => JSON.parse(run.sessions) as Array<Array<string>>)
        .filter((groups) => groups.some(([, ...rows]) => rows.length > 0)),
    );

  // Rows of a group other than Pinned and Needs you come in the order the list gives them, which this test does not pin.
  const whole = (groups: ReadonlyArray<ReadonlyArray<string>>) =>
    groups.map(([title, ...rows]) =>
      title === "Pinned" || title === "Needs you" ? [title, ...rows] : [title, ...rows.toSorted()],
    );

  it.effect(
    "draws the pins pico has, in whole frames that never change, after a real quit and launch with the same user data, also when another client pinned meanwhile, in both groupings",
    () =>
      Effect.gen(function* () {
        const dir = yield* BuiltApp;
        const ids = Array.from({ length: 5 }, (_, n) => idOf(n));
        const [a, b, c, d, e] = ids as [string, string, string, string, string];
        const world = yield* start(ids, true);
        yield* world.send(e, failing("x"));
        const userData = yield* tempDir;
        const deviceHome = yield* tempDir;
        let window = yield* openWindow(world.home.home, userData, deviceHome);
        yield* settled(markOf(window, e), (mark) => mark === "failed", "60 seconds");
        for (const session of [a, b, e]) yield* pickFromMenu(window, session, "Pin");
        yield* sessionsPinned(window, [a, b, e]);
        yield* idle(window, 1500);
        yield* quit(window);

        for (const { unpin, pin, pins, frame, next } of [
          {
            unpin: a,
            pin: c,
            pins: [b, e, c],
            frame: [
              ["Pinned", b, e, c],
              ["harbor", a, d],
            ],
            next: true,
          },
          {
            unpin: b,
            pin: d,
            pins: [c, d],
            frame: [
              ["Needs you", e],
              ["Pinned", c, d],
              ["Recent", a, b],
            ],
            next: false,
          },
        ]) {
          yield* world.script("pico/pins/pin", { session: unpin, pinned: false });
          yield* world.script("pico/pins/pin", { session: pin, pinned: true });
          window = yield* launched(dir, userData, world.home.home, deviceHome);
          yield* sessionsPinned(window, pins);
          yield* idle(window, 1500);
          const frames = yield* drawnFrames(window);
          expect(frames.length).toBeGreaterThan(0);
          const [first, ...rest] = frames.map(whole);
          for (const each of rest) expect(each).toStrictEqual(first);
          expect(first).toStrictEqual(frame);
          if (next) {
            yield* choose(window, "Needs you first");
            yield* pointerAway(window, treeOf(window));
            yield* idle(window, 1500);
          }
          yield* quit(window);
        }
      }).pipe(Effect.scoped),
    600_000,
  );
});
