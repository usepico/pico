import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, quit, shownOnLinux, type Window } from "../test/electron.ts";
import { pickSidebar, promise, settled } from "../test/layout-window.ts";
import { FirstParty, holding, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import {
  groupDrawn,
  openerOf,
  openersIn,
  openerTestId,
  rowOf as rowInTree,
  rowsIn,
} from "../test/session-tree.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const [a, b] = ["01KDVDNA006WS0A7AS7VS1T4A1", "01KDVDNA006WS0A7AS7VS1T4A2"] as const;

let inputs = 0;
const input = () => `01KDVDNAZ9GMVY4WV00000${String((inputs += 1)).padStart(4, "0")}`;

const start = Effect.gen(function* () {
  // Without pico/unread a finished run leaves no Unread dot, so the slot of a row shows its time.
  const home = yield* picoHomeWith(`[plugins."@usepico/unread"]\nenabled = false\n`);
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/harbor`;
  yield* makeDirectory(project);
  const { id: workspace } = (yield* script("pico/workspaces/create", {
    name: "harbor",
    projects: [project],
  })) as { readonly id: string };
  for (const session of [a, b]) {
    yield* script("pico/loop/create", { id: session, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace, session });
  }
  const send = (session: string, text: string) =>
    script("pico/loop/send", { session, id: input(), text });
  return { home, daemon, send, script };
});

const openWindow = (home: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    yield* pickSidebar(window, "Sessions");
    yield* groupDrawn(window);
    yield* pointerAway(window, treeOf(window));
    return window;
  });

// The sessions of the tree top to bottom, each with the text of its slot.
const listOf = (window: Window) =>
  promise(() =>
    rowsIn(treeOf(window)).evaluateAll(
      (items, ids) =>
        items.map((item) => ({
          id:
            item.querySelector(`[data-testid="${ids.opener}"]`)?.getAttribute("data-session") ?? "",
          slot: item.querySelector(`[data-testid="${ids.slot}"]`)?.textContent ?? "",
        })),
      { opener: openerTestId, slot: "workspaces-ui/own-row-slot" },
    ),
  );

const order = (window: Window) => Effect.map(listOf(window), (rows) => rows.map(({ id }) => id));

const rowOf = (window: Window, session: string) => rowInTree(treeOf(window), session);

const Entries = Schema.Struct({ entries: Schema.Array(Schema.Struct({ kind: Schema.String })) });

// Waits until the session has ended as many runs as count, by the entries in its transcript.
const runsEnded = (
  script: (
    name: string,
    input: { readonly [key: string]: Schema.Json },
  ) => Effect.Effect<Schema.Json>,
  session: string,
  count: number,
) =>
  settled(
    Effect.map(
      script("pico/transcript/read", { session, limit: 200 }),
      (read) =>
        Schema.decodeUnknownSync(Entries)(read).entries.filter(({ kind }) => kind === "run-end")
          .length,
    ),
    (ended) => ended >= count,
    "30 seconds",
  );

// The height of each row's button, which is 0 for a row the window has not laid out.
const heights = (window: Window) =>
  promise(() =>
    openersIn(treeOf(window)).evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().height),
    ),
  );

const orderIs = (window: Window, expected: ReadonlyArray<string>) =>
  settled(order(window), (ids) => JSON.stringify(ids) === JSON.stringify(expected), "30 seconds");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "6 minutes",
})("the session list in the desktop window", (it) => {
  it.effect(
    "moves a session to the top at once when the user writes to it, not when a run is stopped, holds the order while the pointer is on the list, and archives from the button of a row without opening it",
    () =>
      Effect.gen(function* () {
        const { home, send, script } = yield* start;
        const window = yield* openWindow(home.home);
        const { page } = window;
        yield* send(a, "one");
        yield* settled(
          listOf(window),
          (rows) => rows.find(({ id }) => id === a)?.slot === "now",
          "30 seconds",
        );
        yield* send(b, "two");
        yield* orderIs(window, [b, a]);
        yield* runsEnded(script, b, 1);
        yield* promise(() => window.page.waitForTimeout(500));
        expect(yield* heights(window)).toStrictEqual([32, 32]);

        // A run that ends Done moves its session once, when the user writes, and not again when it ends.
        const seen: Array<string> = [[b, a].join()];
        const sampler = yield* Effect.forkChild(
          Effect.forever(
            Effect.andThen(
              Effect.map(order(window), (ids) => seen.push(ids.join())),
              Effect.sleep("100 millis"),
            ),
          ),
        );
        yield* send(a, "three");
        yield* runsEnded(script, a, 2);
        yield* promise(() => page.waitForTimeout(1500));
        yield* Fiber.interrupt(sampler);
        expect(seen.filter((each, nth) => each !== seen[nth - 1])).toStrictEqual([
          [b, a].join(),
          [a, b].join(),
        ]);
        yield* send(b, "four");
        yield* orderIs(window, [b, a]);
        yield* runsEnded(script, b, 2);

        // The user's message moves a while its run is open, and the end of that run does not move it again.
        yield* send(a, holding("long"));
        yield* promise(() =>
          openerOf(treeOf(window), a).and(page.locator('[data-mark="running"]')).waitFor(),
        );
        yield* orderIs(window, [a, b]);
        yield* script("pico/loop/interrupt", { session: a });
        yield* promise(() =>
          openerOf(treeOf(window), a)
            .and(page.locator(":not([data-mark])"))
            .waitFor({ timeout: 30_000 }),
        );
        yield* promise(() => page.waitForTimeout(1500));
        expect(yield* order(window)).toStrictEqual([a, b]);

        // With the pointer on the list nothing moves, though the marks still change.
        const box = yield* promise(() => rowOf(window, a).boundingBox());
        if (box === null) return yield* Effect.die("no row");
        yield* promise(() => page.mouse.move(box.x + 40, box.y + box.height / 2));
        yield* send(b, holding("long"));
        yield* promise(() =>
          openerOf(treeOf(window), b).and(page.locator('[data-mark="running"]')).waitFor(),
        );
        expect(
          yield* promise(() =>
            rowOf(window, b)
              .getByRole("button", { name: /^Archive/ })
              .count(),
          ),
        ).toBe(0);
        yield* script("pico/loop/interrupt", { session: b });
        yield* promise(() =>
          openerOf(treeOf(window), b)
            .and(page.locator(":not([data-mark])"))
            .waitFor({ timeout: 30_000 }),
        );
        expect(yield* order(window)).toStrictEqual([a, b]);
        yield* pointerAway(window, treeOf(window));
        yield* orderIs(window, [b, a]);
        yield* promise(() => page.waitForTimeout(1500));
        expect(yield* order(window)).toStrictEqual([b, a]);

        // The button archives the session under the pointer, and Undo puts it back in its place, with the
        // pointer wherever the vanished notice leaves it.
        const row = rowOf(window, a);
        yield* promise(() => row.hover());
        const archive = row.getByRole("button", { name: /^Archive/ });
        yield* promise(() => archive.waitFor({ state: "visible" }));
        yield* promise(() => archive.click());
        yield* orderIs(window, [b]);
        expect(yield* promise(() => page.locator('section[aria-label^="Session "]').count())).toBe(
          0,
        );
        yield* promise(() => page.getByRole("button", { name: "Undo" }).click());
        yield* orderIs(window, [b, a]);

        // The focus stays on a row that moves inside its group, with the pointer off the list.
        yield* pointerAway(window, treeOf(window));
        yield* promise(() => openerOf(treeOf(window), a).focus());
        yield* send(a, "again");
        yield* orderIs(window, [a, b]);
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("data-session")),
          ),
        ).toBe(a);

        yield* promise(() => openerOf(treeOf(window), b).focus());
        yield* promise(() => page.keyboard.press("Tab"));
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          ),
        ).toMatch(/^Archive/);
        yield* quit(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "has the same order and times after the daemon and the window start again, also when a run was open",
    () =>
      Effect.gen(function* () {
        const { home, daemon, send, script } = yield* start;
        let window = yield* openWindow(home.home);
        yield* send(a, "one");
        yield* settled(
          listOf(window),
          (rows) => rows.find(({ id }) => id === a)?.slot === "now",
          "30 seconds",
        );
        yield* send(b, "two");
        yield* orderIs(window, [b, a]);
        yield* runsEnded(script, b, 1);
        yield* send(a, holding("long"));
        yield* promise(() =>
          openerOf(treeOf(window), a).and(window.page.locator('[data-mark="running"]')).waitFor(),
        );
        yield* orderIs(window, [a, b]);
        yield* quit(window);
        yield* daemon.stop;
        yield* startDaemon(home);
        window = yield* openWindow(home.home);
        yield* orderIs(window, [a, b]);
        yield* settled(
          listOf(window),
          (rows) => /^(now|[0-9]m)$/u.test(rows.find(({ id }) => id === b)?.slot ?? ""),
          "30 seconds",
        );
        expect(yield* order(window)).toStrictEqual([a, b]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "has no archive button on a touch screen, and keeps the 44 px rows",
    () =>
      Effect.gen(function* () {
        const { home } = yield* start;
        const window = yield* openWindow(home.home);
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const row = rowOf(window, a);
        yield* promise(() => row.hover());
        const seen = yield* promise(() =>
          row.evaluate(
            (item, opener) => ({
              coarse: matchMedia("(pointer: coarse)").matches,
              archive: getComputedStyle(
                item.querySelector("button[aria-label^='Archive ']") ?? item,
              ).display,
              height: item.querySelector(`[data-testid="${opener}"]`)?.getBoundingClientRect()
                .height,
            }),
            openerTestId,
          ),
        );
        expect(seen).toStrictEqual({ coarse: true, archive: "none", height: 44 });
        yield* quit(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "opens the session on a tap at the end of a row where the device has a mouse and a touch screen",
    () =>
      Effect.gen(function* () {
        const { home } = yield* start;
        const window = yield* openWindow(home.home);
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        const row = rowOf(window, a);
        const archive = row.locator("button[aria-label^='Archive ']");
        const box = yield* promise(() => archive.boundingBox());
        if (box === null) return yield* Effect.die("no archive button where the device has hover");
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        yield* promise(async () => {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        });
        yield* promise(() => page.locator(`section[aria-label="Session ${a}"]`).waitFor());
        expect(yield* order(window)).toHaveLength(2);
        yield* quit(window);
      }).pipe(Effect.scoped),
    240_000,
  );
});
