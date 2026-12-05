import type * as Arr from "effect/Array";
import type * as Cause from "effect/Cause";
import * as Channel from "effect/Channel";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { CallChain, type Link } from "./call-chain.ts";
import { withOwnServices } from "./own-services.ts";

type Pulled<A, E> = Exit.Exit<Arr.NonEmptyReadonlyArray<A>, E | Cause.Done>;

type Reply<A, E> = Deferred.Deferred<Arr.NonEmptyReadonlyArray<A>, E | Cause.Done>;

export interface Subscriptions {
  readonly open: <A, E, R>(
    stream: Stream.Stream<A, E, R>,
    services: Context.Context<R>,
    link: Link,
  ) => Stream.Stream<A, E>;
}

const served = <A, E, R>(
  stream: Stream.Stream<A, E, R>,
  services: Context.Context<R>,
  link: Link,
  demands: Queue.Dequeue<Reply<A, E>>,
): Effect.Effect<Pulled<A, E>> =>
  Effect.gen(function* () {
    const pull = yield* Stream.toPull(stream);
    for (;;) {
      const reply = yield* Queue.take(demands);
      const pulled = yield* Effect.exit(pull);
      Deferred.doneUnsafe(reply, pulled);
      if (Exit.isFailure(pulled)) return pulled;
    }
  }).pipe(
    Effect.scoped,
    Effect.ensuring(Deferred.succeed(link.returned, undefined)),
    Effect.provideService(CallChain, link),
    withOwnServices(services),
  );

export const subscriptions: Effect.Effect<Subscriptions, never, Scope.Scope> = Effect.map(
  FiberSet.make(),
  (owners) => ({
    open: <A, E, R>(stream: Stream.Stream<A, E, R>, services: Context.Context<R>, link: Link) =>
      Stream.fromChannel(
        Channel.fromTransform((_upstream, scope) =>
          Effect.gen(function* () {
            const demands = yield* Queue.unbounded<Reply<A, E>>();
            let unread: Reply<A, E> | undefined;
            let ended: Pulled<A, E> | undefined;
            const owner = yield* FiberSet.run(owners, served(stream, services, link, demands)).pipe(
              Effect.tap((fiber) => Scope.addFinalizer(scope, Fiber.interrupt(fiber))),
              Effect.uninterruptible,
            );
            owner.addObserver((exit) => {
              ended = Exit.isSuccess(exit) ? exit.value : Exit.failCause(exit.cause);
              if (unread !== undefined) Deferred.doneUnsafe(unread, ended);
            });
            return Effect.suspend(() => {
              if (ended !== undefined) return ended;
              if (unread === undefined) {
                unread = Deferred.makeUnsafe<Arr.NonEmptyReadonlyArray<A>, E | Cause.Done>();
                Queue.offerUnsafe(demands, unread);
              }
              return Effect.map(Deferred.await(unread), (chunk) => {
                unread = undefined;
                return chunk;
              });
            });
          }),
        ),
      ),
  }),
);
