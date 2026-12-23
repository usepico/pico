import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Result from "effect/Result";
import {
  type ActionName,
  type Call,
  CallId,
  type PluginName,
  type StopReason,
} from "@usepico/kernel-api";

export const depthLimit = 16;
const shutdownWait = Duration.seconds(1);

interface Live {
  readonly call: Call;
  readonly plugin: PluginName;
  readonly parent: Live | undefined;
  readonly children: Set<Live>;
  readonly signal: Deferred.Deferred<StopReason>;
  fiber: Fiber.Fiber<unknown, unknown> | undefined;
  stopped: StopReason | undefined;
  born: number;
}

export interface Admitted {
  readonly call: Call;
  readonly live: Live;
}

export interface Running<A, E> {
  readonly fiber: Fiber.Fiber<A, E>;
  readonly stopped: () => StopReason | undefined;
  readonly stop: (reason: StopReason) => Effect.Effect<Exit.Exit<A, E>>;
}

export interface Request {
  readonly by: PluginName;
  readonly action: ActionName;
  readonly plugin: PluginName;
  readonly under: Call | undefined;
  readonly current: Call | undefined;
  readonly id: CallId | undefined;
}

export interface CallRegistry {
  readonly isOpen: () => boolean;
  readonly admit: (request: Request) => Result.Result<Admitted, string>;
  readonly abandon: (admitted: Admitted) => Effect.Effect<void>;
  readonly whenStopped: (admitted: Admitted) => Effect.Effect<StopReason>;
  readonly start: <A, E>(
    admitted: Admitted,
    run: Effect.Effect<A, E>,
  ) => Effect.Effect<Running<A, E>>;
  readonly shutdown: Effect.Effect<void>;
}

export const callRegistry = (fibers: FiberSet.FiberSet<unknown, unknown>): CallRegistry => {
  const live = new Map<CallId, Live>();
  const handed = new WeakSet<Call>();
  const drained = Deferred.makeUnsafe<void>();
  let open = true;
  let roots = 0;
  const freeId = (next: () => string) => {
    for (;;) {
      const id = CallId.make(next());
      if (!live.has(id)) return id;
    }
  };
  const parentOf = (request: Request): Result.Result<Live | undefined, string> => {
    const { by, action } = request;
    const under = request.under ?? request.current;
    if (under === undefined) return Result.succeed(undefined);
    if (!handed.has(under))
      return Result.fail(
        `${action} cannot run under the call ${under.id}: under must be the Call value the kernel handed to that call's handler, not a copy of it`,
      );
    const parent = live.get(under.id);
    if (parent?.call !== under)
      return Result.fail(
        `${action} cannot run under the call ${under.id}, because that call has ended`,
      );
    if (request.under !== undefined && parent.plugin !== by)
      return Result.fail(
        `${action} cannot run under the call ${under.id}, because that call is of ${parent.call.action}, an action of ${parent.plugin}, and ${by} can only call under a call of its own actions`,
      );
    return Result.succeed(parent);
  };
  const ended = (entry: Live) => {
    if (live.get(entry.call.id) === entry) live.delete(entry.call.id);
    entry.parent?.children.delete(entry);
    for (const child of entry.children) stopUnsafe(child, "parent");
    if (!open && live.size === 0) Deferred.doneUnsafe(drained, Effect.void);
  };
  const stopUnsafe = (entry: Live, reason: StopReason) => {
    entry.stopped ??= reason;
    Deferred.doneUnsafe(entry.signal, Effect.succeed(entry.stopped));
    entry.fiber?.interruptUnsafe();
  };
  return {
    isOpen: () => open,
    admit: (request) =>
      Result.flatMap(parentOf(request), (parent): Result.Result<Admitted, string> => {
        const chain = Object.freeze(
          parent === undefined
            ? []
            : [
                ...parent.call.chain,
                Object.freeze({
                  id: parent.call.id,
                  action: parent.call.action,
                  by: parent.call.by,
                }),
              ],
        );
        if (chain.length + 1 > depthLimit)
          return Result.fail(
            `${request.action} would be call ${chain.length + 1} in a chain of nested calls, past the maximum depth of ${depthLimit}`,
          );
        if (request.id !== undefined && live.has(request.id))
          return Result.fail(
            `the call id ${request.id} is taken by a call that has not ended; give the call another id or leave the id out`,
          );
        const id =
          request.id ??
          (parent === undefined
            ? freeId(() => `c${++roots}`)
            : freeId(() => `${parent.call.id}/${++parent.born}`));
        const entry: Live = {
          call: Object.freeze({ id, action: request.action, by: request.by, chain }),
          plugin: request.plugin,
          parent,
          children: new Set(),
          signal: Deferred.makeUnsafe<StopReason>(),
          fiber: undefined,
          stopped: undefined,
          born: 0,
        };
        live.set(id, entry);
        handed.add(entry.call);
        parent?.children.add(entry);
        return Result.succeed({ call: entry.call, live: entry });
      }),
    abandon: ({ live: entry }) =>
      Effect.sync(() => {
        if (entry.fiber === undefined) ended(entry);
      }),
    whenStopped: ({ live: entry }) => Deferred.await(entry.signal),
    start: ({ live: entry }, run) =>
      Effect.map(FiberSet.run(fibers, run, { startImmediately: false }), (fiber) => {
        entry.fiber = fiber;
        fiber.addObserver(() => ended(entry));
        if (entry.stopped !== undefined) fiber.interruptUnsafe();
        return {
          fiber,
          stopped: () => entry.stopped,
          stop: (reason) =>
            Effect.suspend(() => {
              entry.stopped ??= reason;
              return Effect.andThen(Fiber.interrupt(fiber), Fiber.await(fiber));
            }),
        };
      }),
    shutdown: Effect.suspend(() => {
      open = false;
      if (live.size === 0) return Effect.void;
      for (const entry of live.values()) entry.stopped ??= "shutdown";
      for (const entry of live.values()) stopUnsafe(entry, "shutdown");
      return Effect.asVoid(Effect.timeoutOption(Deferred.await(drained), shutdownWait));
    }),
  };
};
