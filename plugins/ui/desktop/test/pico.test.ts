import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import { type Shared, sharedHome } from "./pico.ts";

class Probe extends Context.Service<Probe, Shared<number>>()("test/Probe") {}

// Each start acquires a resource, then does what `after` says for that start: "fail", "hang" or nothing.
const probe = (after: ReadonlyArray<"fail" | "hang" | "ok">) =>
  Effect.gen(function* () {
    const counts = { started: 0, released: 0 };
    const acquired = yield* Deferred.make<void>();
    const make = Effect.gen(function* () {
      const n = counts.started++;
      yield* Effect.acquireRelease(Effect.succeed(n), () =>
        Effect.sync(() => {
          counts.released++;
        }),
      );
      yield* Deferred.succeed(acquired, undefined);
      const what = after[n] ?? "ok";
      if (what === "fail") return yield* Effect.die("start failed");
      if (what === "hang") return yield* Effect.never;
      return n;
    });
    const file = yield* Scope.make();
    const context = yield* Layer.buildWithScope(sharedHome(Probe, make), file);
    return { counts, acquired, file, home: Context.get(context, Probe).home };
  });

it.effect(
  "makes the home once, however often it is asked, and releases it when the file's scope closes",
  () =>
    Effect.gen(function* () {
      const { counts, file, home } = yield* probe(["ok"]);
      expect(counts).toStrictEqual({ started: 0, released: 0 });
      expect([yield* home, yield* home]).toStrictEqual([0, 0]);
      expect(counts).toStrictEqual({ started: 1, released: 0 });
      yield* Scope.close(file, Exit.void);
      expect(counts).toStrictEqual({ started: 1, released: 1 });
    }),
);

it.effect("releases what a failed start acquired before the next ask makes the home again", () =>
  Effect.gen(function* () {
    const { counts, home } = yield* probe(["fail", "ok"]);
    yield* Effect.exit(home);
    expect(counts).toStrictEqual({ started: 1, released: 1 });
    expect(yield* home).toBe(1);
    expect(counts).toStrictEqual({ started: 2, released: 1 });
  }),
);

it.effect(
  "releases what an interrupted start acquired before the next ask makes the home again",
  () =>
    Effect.gen(function* () {
      const { counts, acquired, home } = yield* probe(["hang", "ok"]);
      const asking = yield* Effect.forkChild(home);
      yield* Deferred.await(acquired);
      yield* Fiber.interrupt(asking);
      expect(counts).toStrictEqual({ started: 1, released: 1 });
      expect(yield* home).toBe(1);
      expect(counts).toStrictEqual({ started: 2, released: 1 });
    }),
);
