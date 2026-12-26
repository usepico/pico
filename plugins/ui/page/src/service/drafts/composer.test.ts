import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { composerDrafts, sendDouble, sessionId } from "@usepico/composer-ui/testing";
import { Daemon, Drafts } from "@usepico/ui/client";
import { DraftsLive, DraftStore } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

const session = sessionId(1);

// Fails when the effect waits for anything.
const inThisTask = <A>(effect: Effect.Effect<A>) => Effect.runSync(effect);

it.effect(
  "a key in the composer is in its draft and in what the composer shows in the same task, also while the device database is busy and the window has not told of the change",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(deviceDbAt());
      const context = yield* Layer.build(
        DraftsLive.pipe(
          Layer.provide(DraftStore.layer("a/")),
          Layer.provide(Layer.succeedContext(database)),
        ),
      );
      const drafts = Context.get(context, Drafts);
      const quiet = Stream.concat(Stream.take(drafts.all, 1), Stream.never);
      const composer = yield* composerDrafts.pipe(
        Effect.provideService(Drafts, { ...drafts, all: quiet }),
        Effect.provideService(
          Daemon,
          Daemon.of({ call: sendDouble().call, subscribe: () => Effect.die("no action") as never }),
        ),
      );
      const [started, busy] = [yield* Deferred.make<void>(), yield* Deferred.make<void>()];
      const sql = Context.get(database, SqlClient.SqlClient);
      yield* sql
        .withTransaction(Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(busy)))
        .pipe(Effect.forkScoped);
      yield* Deferred.await(started);
      for (const text of ["h", "he", "hel"]) {
        inThisTask(composer.type(session, text));
        expect([composer.shown(session).text, inThisTask(drafts.of(session)).text]).toStrictEqual([
          text,
          text,
        ]);
        yield* Effect.yieldNow;
      }
    }).pipe(Effect.scoped),
);
