import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { Current, Page, type Started } from "@usepico/page-build/page";
import { SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";
import { FrontEnd } from "@usepico/ui-desktop/front-end";
import {
  Connection,
  DraftStore,
  type Plugin,
  Plugins,
  shownTabs,
} from "@usepico/ui-page/front-end";
import {
  deviceDbAt,
  makeDirectory,
  picoHome,
  startServer,
  writeFile,
} from "@usepico/ui-page/testing";
import * as TestClock from "effect/testing/TestClock";
import { serveRoutes } from "../../../test/daemon.ts";
import { daemonOf } from "../../../test/page.ts";

const [mine, other] = ["aaaaaaaaaaaa", "bbbbbbbbbbbb"];
const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");

const on = (name: string) => ({
  package: `@${name}`,
  name,
  status: { _tag: "On" } as const,
});
const off = (name: string, reason: string, problem: boolean, restricted = false) => ({
  package: `@${name}`,
  name: null,
  status: { _tag: "Off", reason, problem, restricted } as const,
});
const started = (page: string, plugins: Started["plugins"]): Started => ({
  page,
  plugins,
  restricted: null,
});

// Leaves on disk what a start that became ready with started does.
const ready = (home: string, { page, plugins }: Started) =>
  Effect.gen(function* () {
    yield* makeDirectory(`${home}/page/${page}/desktop`);
    yield* writeFile(`${home}/page/${page}/desktop/index.html`, "");
    yield* writeFile(
      `${home}/page/${page}/page.json`,
      yield* Effect.orDie(
        Schema.encodeEffect(Page)({
          id: page,
          version: "v1",
          shells: { desktop: [], phone: [] },
          code: { desktop: [], phone: [] },
        }),
      ),
    );
    yield* writeFile(
      `${home}/page/current.json`,
      yield* Effect.orDie(
        Schema.encodeEffect(Current)({ page, plugins, restricted: null, previous: null, pid: 1 }),
      ),
    );
  });

const turns = Effect.promise(async () => {
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
});

// Long enough for what is on its way between the window, its routes and pico/server to arrive.
const arrived = TestClock.withLive(Effect.sleep("150 millis"));

const modules: Readonly<Record<string, unknown>> = {
  "clock.js": { default: UiPlugin.define(UiPlugin.api("me/clock", {}), {}) },
  "notes.js": { default: UiPlugin.define(UiPlugin.api("me/notes", {}), {}) },
};

// The front end of a window that has the page mine, with the page halves of @me/clock, @me/notes,
// @me/torn, whose module throws, and @me/stuck, whose module never finishes loading. It runs what a person would see as lists of plugins, and records its imports
// and reloads in the order they came.
const windowOn = (serverDir: string) =>
  Effect.gen(function* () {
    const events: Array<string> = [];
    let readsOfDisk = 0;
    const launch = { _tag: "Home", serverDir } as const;
    const database = yield* Layer.build(Layer.orDie(deviceDbAt()));
    const context = yield* Layer.build(
      FrontEnd({
        launch,
        origin: yield* serveRoutes(launch, (path) => {
          if (path === "/current.json") readsOfDisk += 1;
        }),
        store: Layer.succeedContext(database),
        content: {
          id: mine,
          plugins: ["clock", "notes", "torn", "stuck"].map((name) => ({
            package: `@me/${name}`,
            entry: `${name}.js`,
            id: name,
          })),
        },
        importEntry: (entry) =>
          Effect.suspend(() => {
            events.push(`import ${entry}`);
            if (entry === "stuck.js") return Effect.never;
            return entry in modules ? Effect.succeed(modules[entry]) : Effect.fail("Error: boom");
          }),
        reload: () => void events.push("reload"),
        requests: yield* Queue.unbounded(),
        tabs: yield* shownTabs,
      }),
    );
    const said = (plugin: Plugin) =>
      plugin._tag === "Broken" ? plugin.problem : `${plugin.plugin} on`;
    const { plugins } = Context.get(context, Plugins);
    const { links } = Context.get(context, Connection);
    return {
      events,
      drafts: Context.get(context, DraftStore),
      // Lets no write of the window end until the effect it gives runs.
      holdWrites: Effect.gen(function* () {
        const holds = yield* Deferred.make<void>();
        const held = yield* Deferred.make<void>();
        yield* Effect.forkScoped(
          Context.get(database, SqlClient.SqlClient).withTransaction(
            Effect.andThen(Deferred.succeed(holds, undefined), Deferred.await(held)),
          ),
        );
        yield* Deferred.await(holds);
        return { release: Deferred.succeed(held, undefined) };
      }),
      // Waits until the window has read what the last start left on disk.
      readDisk: Effect.gen(function* () {
        while (readsOfDisk === 0) yield* turns;
        yield* arrived;
      }),
      until: (check: (list: ReadonlyArray<string>) => boolean) =>
        plugins.pipe(
          Stream.map((list) => list.map(said)),
          Stream.filter(check),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        ),
      linked: (tag: "Connected" | "Disconnected") =>
        links.pipe(
          Stream.filter((link) => link._tag === tag),
          Stream.runHead,
        ),
    };
  });

const pico = (home: string, serverDir: string, answer: Effect.Effect<Started>) =>
  startServer(home, serverDir, [daemonOf(answer)]);

const again = Effect.andThen(TestClock.adjust("1 second"), Effect.yieldNow);

const rows = [
  on("me/clock"),
  on("me/torn"),
  on("me/headless"),
  off("me/bad", "src/index.ts:2:10: no such name", true),
  off("me/quiet", "disabled in pico.toml", false),
  off("me/held", "pico runs restricted", true, true),
];
const seen = [
  "me/clock on",
  "the ui module of me/torn failed to load: Error: boom",
  "@me/bad: src/index.ts:2:10: no such name",
];

describe("the plugins of the window's page", () => {
  it.effect(
    "are those pico has on that the page holds, with every plugin that a problem turned off and none the user chose to go without or that only a restricted start turned off, and follow the next start without a reload while the page stays",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* ready(home, started(mine, rows));
        const first = yield* pico(home, serverDir, Effect.succeed(started(mine, rows)));
        const window = yield* windowOn(serverDir);
        expect(yield* window.until((list) => list.length > 0)).toStrictEqual(seen);

        yield* first.stop;
        yield* window.linked("Disconnected");
        const next = [off("me/clock", "its setup failed", true), on("me/notes")];
        yield* pico(home, serverDir, Effect.succeed(started(mine, next)));
        yield* again;
        expect(yield* window.until((list) => list.includes("me/notes on"))).toStrictEqual([
          "@me/clock: its setup failed",
          "me/notes on",
        ]);
        expect(window.events).toStrictEqual([
          "import clock.js",
          "import torn.js",
          "import notes.js",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("are those of the last ready start in a window that starts without pico", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* ready(home, started(mine, rows));
      const window = yield* windowOn(serverDir);
      expect(yield* window.until(() => true)).toStrictEqual(seen);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "never run in a window whose page is not pico's, which opens pico's page once, as soon as its drafts are written",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* ready(home, started(other, rows));
        const answer = yield* Deferred.make<Started>();
        yield* pico(home, serverDir, Deferred.await(answer));
        const window = yield* windowOn(serverDir);
        yield* window.linked("Connected");
        const { release } = yield* window.holdWrites;
        yield* window.drafts.update(session, (draft) => ({ ...draft, text: "half a mess" }));
        yield* Deferred.succeed(answer, started(other, rows));
        yield* window.readDisk;
        expect(window.events).toStrictEqual([]);
        yield* release;
        while (window.events.length === 0) yield* turns;
        yield* again;
        yield* turns;
        expect(window.events).toStrictEqual(["reload"]);
      }).pipe(Effect.scoped),
  );

  it.effect("give way to pico's next page also while one of them never finishes loading", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const stuck = [on("me/clock"), on("me/stuck")];
      const first = yield* pico(home, serverDir, Effect.succeed(started(mine, stuck)));
      const window = yield* windowOn(serverDir);
      while (window.events.length < 2) yield* turns;
      yield* first.stop;
      yield* window.linked("Disconnected");
      yield* ready(home, started(other, stuck));
      yield* pico(home, serverDir, Effect.succeed(started(other, stuck)));
      yield* again;
      yield* window.linked("Connected");
      yield* window.readDisk;
      while (window.events.length < 3) yield* turns;
      expect(window.events.at(-1)).toBe("reload");
    }).pipe(Effect.scoped),
  );

  it.effect("give way to pico's page 3 seconds later when a draft cannot be written", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      yield* ready(home, started(other, rows));
      const answer = yield* Deferred.make<Started>();
      yield* pico(home, serverDir, Deferred.await(answer));
      const window = yield* windowOn(serverDir);
      yield* window.linked("Connected");
      yield* window.holdWrites;
      yield* window.drafts.update(session, (draft) => ({ ...draft, text: "half a mess" }));
      yield* Deferred.succeed(answer, started(other, rows));
      yield* window.readDisk;
      let seconds = 0;
      while (window.events.length === 0 && seconds < 10) {
        yield* TestClock.adjust("1 second");
        yield* turns;
        seconds += 1;
      }
      expect(window.events).toStrictEqual(["reload"]);
      expect(seconds).toBeGreaterThanOrEqual(3);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stay when pico names a page its home does not have, which the window says instead of a reload",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* ready(home, started(mine, [on("me/clock")]));
        const problem = `This window shows the page ${mine}, but pico runs with the page ${other}, which its home does not have. Restart pico to build it again.`;
        const first = yield* pico(home, serverDir, Effect.succeed(started(other, rows)));
        const fresh = yield* windowOn(serverDir);
        expect(yield* fresh.until(() => true)).toStrictEqual([problem]);
        yield* first.stop;

        const open = yield* windowOn(serverDir);
        yield* open.until((list) => list.includes("me/clock on"));
        yield* pico(home, serverDir, Effect.succeed(started(other, rows)));
        yield* again;
        expect(yield* open.until((list) => list.length > 1)).toStrictEqual([
          "me/clock on",
          problem,
        ]);
        expect([fresh.events, open.events]).toStrictEqual([[], ["import clock.js"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stay as they are while a pico that is not ready yet has no answer, and when it stops without one; a window opened meanwhile then shows those of the last ready start",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        yield* ready(home, started(mine, [on("me/clock")]));
        const open = yield* windowOn(serverDir);
        yield* open.until((list) => list.includes("me/clock on"));
        const starting = yield* pico(home, serverDir, Effect.never);
        yield* again;
        yield* open.linked("Connected");
        const late = yield* windowOn(serverDir);
        yield* late.linked("Connected");
        // A start may take longer than pico gives a call that sets no limit of its own.
        yield* arrived;
        // By the second, so that pico answers what asks whether it is still there.
        for (let second = 0; second < 30; second += 1) {
          yield* TestClock.adjust("1 second");
          yield* turns;
        }
        yield* arrived;
        expect(yield* open.until(() => true)).toStrictEqual(["me/clock on"]);
        expect(late.events).toStrictEqual([]);

        yield* starting.stop;
        expect(yield* late.until(() => true)).toStrictEqual(["me/clock on"]);
        yield* open.linked("Disconnected");
        yield* turns;
        expect(yield* open.until(() => true)).toStrictEqual(["me/clock on"]);
        expect([open.events, late.events]).toStrictEqual([
          ["import clock.js"],
          ["import clock.js"],
        ]);
      }).pipe(Effect.scoped),
  );
});
