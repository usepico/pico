import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Result from "effect/Result";
import { type ActionName, type Call, CallId, type PluginName } from "@pico/kernel-api";

export const depthLimit = 16;
const shutdownWait = Duration.seconds(1);

export type Stop = "caller" | "timeout" | "parent" | "shutdown";

interface Live {
  readonly call: Call;
  readonly plugin: PluginName;
  readonly fiber: Fiber.Fiber<unknown, unknown>;
  readonly children: Set<Live>;
  stopped: Stop | undefined;
  born: number;
}

export interface Admitted {
  readonly call: Call;
  readonly parent: Live | undefined;
}

export interface Running<A, E> {
  readonly call: Call;
  readonly fiber: Fiber.Fiber<A, E>;
  readonly stopped: () => Stop | undefined;
  readonly stop: (reason: Stop) => Effect.Effect<Exit.Exit<A, E>>;
}

export interface Request {
  readonly by: PluginName;
  readonly action: ActionName;
  readonly under: Call | undefined;
  readonly id: CallId | undefined;
}

export interface CallRegistry {
  readonly isOpen: () => boolean;
  readonly admit: (request: Request) => Result.Result<Admitted, string>;
  readonly start: <A, E>(
    admitted: Admitted,
    plugin: PluginName,
    run: Effect.Effect<A, E>,
  ) => Effect.Effect<Running<A, E>>;
  readonly shutdown: Effect.Effect<void>;
}

const stopUnsafe = (live: Live, reason: Stop) => {
  live.stopped ??= reason;
  live.fiber.interruptUnsafe();
};

export const callRegistry = (fibers: FiberSet.FiberSet<unknown, unknown>): CallRegistry => {
  const live = new Map<CallId, Live>();
  const drained = Deferred.makeUnsafe<void>();
  let open = true;
  let roots = 0;
  const freeId = (next: () => string) => {
    for (;;) {
      const id = CallId.make(next());
      if (!live.has(id)) return id;
    }
  };
  const parentOf = ({ by, action, under }: Request): Result.Result<Live | undefined, string> => {
    if (under === undefined) return Result.succeed(undefined);
    const parent = live.get(under.id);
    if (parent === undefined || parent.call.action !== under.action)
      return Result.fail(
        `${action} cannot run under the call ${under.id}, because that call has ended`,
      );
    if (parent.plugin !== by)
      return Result.fail(
        `${action} cannot run under the call ${under.id}, because that call is of ${parent.call.action}, an action of ${parent.plugin}, and ${by} can only call under a call of its own actions`,
      );
    return Result.succeed(parent);
  };
  const ended = (entry: Live) => {
    if (live.get(entry.call.id) === entry) live.delete(entry.call.id);
    for (const child of entry.children) stopUnsafe(child, "parent");
    if (!open && live.size === 0) Deferred.doneUnsafe(drained, Effect.void);
  };
  return {
    isOpen: () => open,
    admit: (request) =>
      Result.flatMap(parentOf(request), (parent): Result.Result<Admitted, string> => {
        const chain =
          parent === undefined
            ? []
            : [
                ...parent.call.chain,
                { id: parent.call.id, action: parent.call.action, by: parent.call.by },
              ];
        if (chain.length + 1 > depthLimit)
          return Result.fail(
            `${request.action} would be call ${chain.length + 1} in a chain of nested calls, past the maximum depth of ${depthLimit}`,
          );
        if (parent === undefined && request.id !== undefined && live.has(request.id))
          return Result.fail(
            `the call id ${request.id} is taken by a call that has not ended; give the call another id or leave the id out`,
          );
        const id =
          parent === undefined
            ? (request.id ?? freeId(() => `c${++roots}`))
            : freeId(() => `${parent.call.id}/${++parent.born}`);
        return Result.succeed({
          call: { id, action: request.action, by: request.by, chain },
          parent,
        });
      }),
    start: (admitted, plugin, run) =>
      Effect.map(FiberSet.run(fibers, run, { startImmediately: false }), (fiber) => {
        const entry: Live = {
          call: admitted.call,
          plugin,
          fiber,
          children: new Set(),
          stopped: undefined,
          born: 0,
        };
        const { parent } = admitted;
        live.set(entry.call.id, entry);
        parent?.children.add(entry);
        fiber.addObserver(() => {
          parent?.children.delete(entry);
          ended(entry);
        });
        if (!open) stopUnsafe(entry, "shutdown");
        else if (parent !== undefined && live.get(parent.call.id) !== parent)
          stopUnsafe(entry, "parent");
        return {
          call: entry.call,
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
      for (const entry of live.values()) stopUnsafe(entry, "shutdown");
      return Effect.asVoid(Effect.timeoutOption(Deferred.await(drained), shutdownWait));
    }),
  };
};
