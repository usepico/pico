import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Connection } from "@usepico/ui-page/front-end";
import { Daemon } from "@usepico/ui/client";
import { updateOf } from "@usepico/ui-mobile/phone";
import { phoneShell } from "../../test/shell.ts";

type Link = { readonly _tag: "Connected" | "Disconnected" };
const offline: Link = { _tag: "Disconnected" };
const untouched = {
  mayGo: Effect.succeed(true),
  moment: Effect.void,
  change: Effect.never,
  kept: Effect.succeed(true),
};

// The part of a page that takes pico's later pages, with a connection whose states the test gives.
const running = (links: Stream.Stream<Link>) =>
  Effect.gen(function* () {
    const { shell } = yield* phoneShell();
    const said: Array<string> = [];
    const failed: Array<string> = [];
    const pages = {
      ...shell.pages,
      failed: (reason: string) =>
        Effect.sync(() => {
          failed.push(reason);
        }),
    };
    const started = Effect.sync(() => {
      said.push("started");
    });
    const { run } = yield* updateOf({ pages, handover: untouched, report: false, started });
    return {
      said,
      failed,
      build: Layer.build(
        run.pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(Connection, { links } as never),
              Layer.succeed(Daemon, {
                call: () => Effect.never,
                subscribe: () => Stream.never,
              } as never),
            ),
          ),
        ),
      ),
    };
  });

it.effect(
  "says that the page started once the connection has a first state, also a disconnected one",
  () =>
    Effect.gen(function* () {
      const page = yield* running(Stream.concat(Stream.make(offline), Stream.never));
      yield* Effect.scoped(page.build);
      expect(page.said).toStrictEqual(["started"]);
    }),
);

it.effect(
  "fails the page, which the app refuses, when the part that takes later pages dies at its start",
  () =>
    Effect.gen(function* () {
      const page = yield* running(Stream.die(new Error("no connection service")));
      const exit = yield* Effect.exit(Effect.scoped(page.build));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(page.said).toStrictEqual([]);
    }),
);

it.effect(
  "has the app refuse the page, and so show another, when that part dies after the page started",
  () =>
    Effect.gen(function* () {
      const went = yield* Deferred.make<void>();
      const links = Stream.concat(
        Stream.make(offline),
        Stream.fromEffect(Deferred.await(went)).pipe(
          Stream.flatMap(() => Stream.die(new Error("the updater broke"))),
        ),
      );
      const page = yield* running(links);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* page.build;
          expect(page.said).toStrictEqual(["started"]);
          yield* Deferred.succeed(went, undefined);
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
          expect(page.failed).toHaveLength(1);
          expect(page.failed[0]).toContain("the updater broke");
        }),
      );
    }),
);

it.effect(
  "stops saying that pico's newest page did not start once pico runs with the shown page again",
  () =>
    Effect.gen(function* () {
      const { shell } = yield* phoneShell();
      let refused: { id: string; reason: string } | null = {
        id: "bbbbbbbbbbbb",
        reason: "it did not start",
      };
      const pages = {
        ...shell.pages,
        status: Effect.sync(() => ({ shown: "aaaaaaaaaaaa", ready: null, refused, detour: false })),
        offered: () =>
          Effect.sync(() => {
            refused = null;
          }),
      };
      const { run, changes } = yield* updateOf({
        pages,
        handover: untouched,
        report: false,
        started: Effect.void,
      });
      const daemon = Layer.succeed(Daemon, {
        call: () => Effect.succeed({ id: "aaaaaaaaaaaa", files: [] }),
        subscribe: () => Stream.never,
      } as never);
      const links = Stream.concat(Stream.make({ _tag: "Connected" } as const), Stream.never);
      const states = yield* Effect.scoped(
        Effect.gen(function* () {
          yield* Layer.build(
            run.pipe(
              Layer.provide(Layer.mergeAll(Layer.succeed(Connection, { links } as never), daemon)),
            ),
          );
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 50 }));
          return yield* Stream.runCollect(Stream.take(changes, 1));
        }),
      );
      expect(states[0]?.refused).toBeNull();
    }),
);
