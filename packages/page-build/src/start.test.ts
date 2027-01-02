import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import { openPage, readCurrent } from "@usepico/page-build";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { services, setup, write } from "../test/release.ts";

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("a build that a user's plugin breaks without a message about it", () => {
  it.effect("is made again without the user's plugins, which are off with what happened", () =>
    Effect.gen(function* () {
      const { build, content, user } = yield* setup;
      const quits = yield* user("quits", { "ui.ts": "export default 1;\n" });
      const own = ["@usepico/clock-ui"];
      const alone = yield* build([quits]);
      expect(alone.failed).toStrictEqual([
        {
          package: "@me/quits",
          reason: "the window's page did not build with it: the build exited with code 7",
        },
      ]);
      expect((yield* content(alone.id)).plugins.map((each) => each.package)).toStrictEqual(own);
      const good = yield* user("good", { "ui.ts": "export default 1;\n" });
      const { id, failed } = yield* build([good, quits]);
      const reason =
        "the window's page did not build with the plugins in user/plugins/, and pico cannot tell which one is at fault: the build exited with code 7";
      expect(failed).toStrictEqual([
        { package: "@me/good", reason },
        { package: "@me/quits", reason },
      ]);
      expect(id).toBe(alone.id);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect(
    "of the phone's page alone leaves the user's plugins out of both pages, with what happened",
    () =>
      Effect.gen(function* () {
        const { build, content, phoneContent, user } = yield* setup;
        const quits = yield* user("phone-quits", { "ui.ts": "export default 1;\n" });
        const good = yield* user("good", { "ui.ts": "export default 1;\n" });
        const { id, failed } = yield* build([good, quits]);
        const reason =
          "the window's page did not build with the plugins in user/plugins/, and pico cannot tell which one is at fault: the build exited with code 7";
        expect(failed).toStrictEqual([
          { package: "@me/good", reason },
          { package: "@me/phone-quits", reason },
        ]);
        const own = ["@usepico/clock-ui"];
        expect((yield* content(id)).plugins.map((each) => each.package)).toStrictEqual(own);
        expect((yield* phoneContent(id)).plugins.map((each) => each.package)).toStrictEqual(own);
      }).pipe(Effect.scoped, Effect.provide(services)),
  );

  it.effect("has 10 seconds, after which its process is gone and the start goes on", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { build, release, user } = yield* setup;
      const hangs = yield* user("hangs", { "ui.ts": "export default 1;\n" });
      const pid = `${release}/plugins/ui/desktop/src/pid`;
      const building = yield* Effect.forkChild(build([hangs]));
      const written = fs.exists(pid);
      yield* written.pipe(
        Effect.tap(() => TestClock.withLive(Effect.sleep("10 millis"))),
        Effect.repeat({ until: (found) => found }),
      );
      yield* TestClock.adjust("10 seconds");
      const { failed } = yield* Fiber.join(building);
      expect(failed).toStrictEqual([
        {
          package: "@me/hangs",
          reason: "the window's page did not build with it: the build did not finish within 10s",
        },
      ]);
      expect(isAlive(Number(yield* fs.readFileString(pid)))).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(services)),
  );
});

describe("the page a window opens", () => {
  it.effect(
    "changes once a start is ready, and the one before stays for the windows that have it, also when starts that never became ready built others or a start builds the same one again",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home } = yield* setup;
        const current = Effect.map(readCurrent(home), Option.getOrUndefined);
        const kept = Effect.map(fs.readDirectory(`${home}/page`), (names) => names.toSorted());
        const start = (version: string) =>
          Effect.gen(function* () {
            const { id } = yield* build([], version);
            yield* openPage(home, { page: id, plugins: [], restricted: null });
            return id;
          });
        expect(yield* current).toBeUndefined();
        const first = yield* start("v1");
        expect(yield* current).toMatchObject({ page: first, previous: null, pid: process.pid });
        yield* write(`${home}/page/.next-1/page/desktop/page.js`, "half");
        const trial = yield* build([], "trial");
        expect(yield* current).toMatchObject({ page: first });
        expect(yield* kept).toStrictEqual([first, trial.id, "current.json"].toSorted());
        const second = yield* start("v2");
        expect(yield* start("v2")).toBe(second);
        expect(yield* current).toMatchObject({ page: second, previous: first });
        expect(yield* kept).toStrictEqual([first, second, "current.json"].toSorted());
        const third = yield* start("v3");
        expect(yield* kept).toStrictEqual([second, third, "current.json"].toSorted());
        yield* write(`${home}/page/current.json`, '{"page": "');
        expect(yield* current).toBeUndefined();
        yield* start("v3");
        expect(yield* current).toMatchObject({ page: third, previous: null });
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  );

  it.effect(
    "is ready also when what earlier starts left behind cannot be removed",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { build, home } = yield* setup;
        const locked = [`${home}/page/.next-1`, `${home}/page/aaaaaaaaaaaa`];
        for (const dir of locked) {
          yield* write(`${dir}/desktop/page.js`, "old");
          yield* fs.chmod(`${dir}/desktop`, 0o500);
          yield* Effect.addFinalizer(() => Effect.ignore(fs.chmod(`${dir}/desktop`, 0o700)));
        }
        yield* write(`${home}/page/bbbbbbbbbbbb/page.json`, "old");
        const { id } = yield* build([]);
        yield* openPage(home, { page: id, plugins: [], restricted: null });
        expect(Option.getOrUndefined(yield* readCurrent(home))).toMatchObject({ page: id });
        expect((yield* fs.readDirectory(`${home}/page`)).toSorted()).toStrictEqual(
          [".next-1", id, "aaaaaaaaaaaa", "current.json"].toSorted(),
        );
      }).pipe(Effect.scoped, Effect.provide(services)),
    30_000,
  );
});
