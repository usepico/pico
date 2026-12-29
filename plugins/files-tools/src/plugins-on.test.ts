import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { FilesToolsApi } from "@usepico/files-tools/api";
import { type Mounted, untilSleeping } from "@usepico/kernel/testing";
import { Hooks, Plugin, type PluginName } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called, resultsIn, said, toolSchemasIn } from "@usepico/pi-providers/testing";
import {
  askAndWait,
  failureOf,
  readAny,
  S1,
  S2,
  tempDir,
  withFiles,
  writeText,
} from "../test/files-tools.ts";
import { pdfReader, reader, readersPlugin, rowsOf, textOf, withReaders } from "../test/readers.ts";

const SwitchApi = Plugin.api("acme/switch", {});

// The plugin acme/switch, which takes the plugins now lists out for S1, or fails when it is "fails",
// after the time given, and counts the times it is asked.
const switching = (
  now: { takesOut: ReadonlyArray<PluginName> | "fails" },
  after = Duration.zero,
) => {
  let asked = 0;
  const plugin: Mounted = [
    "acme-switch",
    Plugin.define(SwitchApi, {
      requires: [LoopApi],
      setup: () =>
        Hooks.on(
          LoopApi.hooks.plugins,
          (value) =>
            Effect.suspend(() => {
              asked++;
              const { takesOut } = now;
              if (takesOut === "fails") return Effect.fail("the profiles are gone");
              return Effect.succeed(
                value.session === S1
                  ? { ...value, plugins: value.plugins.filter((each) => !takesOut.includes(each)) }
                  : value,
              );
            }).pipe(Effect.delay(after)),
          { stage: "filter", timeout: Duration.minutes(1) },
        ),
    }),
  ];
  return { plugin, asked: () => asked };
};

const web = (dir: string) =>
  reader("web", "demo: addresses", ({ path }) =>
    Effect.succeed(path.startsWith("demo://") ? { path: `${dir}/page.md` } : null),
  );

describe("the readers of a plugin that is off for a session", () => {
  it.effect(
    "are not in read's description, and neither the model's read nor a direct one asks them, while a read for another session or without one does",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/page.md`, "the page\n");
        const pages = web(dir);
        const { result, bodies } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            yield* askAndWait("read it", dir);
            const direct = yield* failureOf(
              readAny({ path: "demo://page", cwd: dir, session: S1 }),
            );
            const asked = pages.inputs.length;
            return {
              direct,
              asked,
              other: yield* textOf({ path: "demo://page", session: S2 }),
              none: yield* textOf({ path: "demo://page" }),
            };
          }),
          [[called("call_1", "read", { path: "demo://page" })], [said("好")]],
          [withReaders(pages), switching({ takesOut: [readersPlugin] }).plugin],
        );
        const missing = expect.stringContaining("demo://page does not exist.");
        const shown = toolSchemasIn(bodies[0]).find(({ name }) => name === "read");
        expect(shown?.description).toBe(
          `${FilesToolsApi.actions.read.description} Also reads: PNG, JPEG, GIF and WebP images, shown as images.`,
        );
        expect(resultsIn(bodies[1])).toStrictEqual([
          { call: "call_1", failed: true, text: missing },
        ]);
        expect(result).toStrictEqual({
          direct: missing,
          asked: 0,
          other: "[demo://page]\n1:the page",
          none: "[demo://page]\n1:the page",
        });
      }).pipe(Effect.scoped),
  );
});

describe("the plugins that are on for a session", () => {
  it.effect(
    "fail its read when the plugins hook fails, so no reader is asked, and are not looked up for a read without a session",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* writeText(`${dir}/page.md`, "the page\n");
        const pages = web(dir);
        const { plugin, asked } = switching({ takesOut: "fails" });
        const { result } = yield* withFiles(
          dir,
          Effect.gen(function* () {
            const failure = yield* failureOf(readAny({ path: "demo://page", session: S1 }));
            const reached = [pages.inputs.length, asked()];
            const none = yield* textOf({ path: "demo://page" });
            return { failure, reached, none, asked: asked() };
          }),
          [],
          [withReaders(pages), plugin],
        );
        expect(result).toStrictEqual({
          failure:
            "the hook pico/loop/plugins failed, because the handler of acme/switch failed; the details are in pico's log",
          reached: [0, 1],
          none: "[demo://page]\n1:the page",
          asked: 1,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("take none of the minute read's readers have when their lookup is slow", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/page.md`, "the page\n");
      const [lookup, reading] = [Duration.seconds(14), Duration.seconds(59)];
      const pages = reader("slow", "demo: addresses", ({ path }) =>
        path.startsWith("demo://")
          ? Effect.delay(Effect.succeed({ path: `${dir}/page.md` }), reading)
          : Effect.succeed(null),
      );
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          const read = yield* Effect.forkChild(textOf({ path: "demo://page", session: S1 }));
          for (const wait of [lookup, reading]) {
            yield* untilSleeping(Duration.toMillis(wait));
            yield* TestClock.adjust(wait);
          }
          return yield* Fiber.join(read);
        }),
        [],
        [withReaders(pages), switching({ takesOut: [] }, lookup).plugin],
      );
      expect(result).toBe("[demo://page]\n1:the page");
    }).pipe(Effect.scoped),
  );

  it.effect("are not looked up for a later page of a conversion", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeText(`${dir}/x.pdf`, "%PDF-1.7");
      const where = { path: "x.pdf", cwd: dir, session: S1 };
      const now: Parameters<typeof switching>[0] = { takesOut: [] };
      const { plugin, asked } = switching(now);
      const { result } = yield* withFiles(
        dir,
        Effect.gen(function* () {
          yield* textOf({ ...where, limit: 1 });
          now.takesOut = "fails";
          const page = yield* textOf({ ...where, offset: 2, limit: 1 });
          return { page, asked: asked() };
        }),
        [],
        [withReaders(pdfReader(dir, 2)), plugin],
      );
      expect(result).toStrictEqual({ page: `[x.pdf]\n${rowsOf(1, 2, 2)[0]}`, asked: 1 });
    }).pipe(Effect.scoped),
  );
});
