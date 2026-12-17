import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  ActionFailed,
  Actions,
  type CallId,
  Decision,
  Hooks,
  KernelApi,
  Plugin,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type ToolGroup, ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import { ReplApi } from "./api.ts";
import { runCell } from "./cell.ts";
import { type KernelProcess, spawnKernel } from "./kernel-process.ts";
import {
  cellText,
  defaultTimeout,
  goneText,
  rejected,
  replRejected,
  replTool,
  startText,
} from "./model-text.ts";
import type { Reply, Request } from "./protocol.ts";

const replGroup: ToolGroup = {
  group: "repl",
  description: "Run TypeScript cells that call tools.",
  tools: [
    {
      tool: replTool,
      action: ReplApi.actions.run.name,
      mode: "eager",
      context: ["cwd", "session"],
    },
  ],
};

// pico/tools words its own failures with tool names; the kernel's failures of its actions, such as
// a denial by an action-call handler, name the action the cell called through.
const toolWorded = (message: string) =>
  message
    .replaceAll(ToolsApi.actions.run.name, "tools.call")
    .replaceAll(ToolsApi.actions.search.name, "tools.search");

const replied = <A extends Schema.Json, R>(called: Effect.Effect<A, ActionFailed, R>) =>
  called.pipe(
    Effect.map((value): Reply => ({ ok: true, value })),
    Effect.catch((error) => Effect.succeed<Reply>({ ok: false, error: toolWorded(error.message) })),
  );

export const repl = Plugin.define(ReplApi, {
  requires: [LoopApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const kernels = new Map<SessionId, KernelProcess>();
      const lost = new Map<SessionId, ReadonlyArray<string>>();
      const locks = new Map<SessionId, Semaphore.Semaphore>();
      // Archive and delete give a session a new epoch, so cells queued before them do not run.
      const epochs = new Map<SessionId, object>();
      const running = new Map<CallId, SessionId>();
      let cells = 0;
      const lockOf = (session: SessionId) => {
        const lock = locks.get(session) ?? Semaphore.makeUnsafe(1);
        locks.set(session, lock);
        return lock;
      };
      const epochOf = (session: SessionId) => {
        const epoch = epochs.get(session) ?? {};
        epochs.set(session, epoch);
        return epoch;
      };
      const stop = (session: SessionId, kernel: KernelProcess | undefined) =>
        Effect.sync(() => {
          kernel?.kill();
          if (kernel === undefined || kernels.get(session) !== kernel) return;
          kernels.delete(session);
          lost.set(session, kernel.names);
        });
      const end = (session: SessionId) =>
        Effect.andThen(
          Effect.sync(() => epochs.delete(session)),
          stop(session, kernels.get(session)),
        );
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          for (const kernel of kernels.values()) kernel.kill();
          kernels.clear();
        }),
      );
      const serve = (session: SessionId, cwd: string) => (request: Request) => {
        if (request.type === "search")
          return replied(
            Effect.map(
              Actions.call(ToolsApi.actions.search, { session, cwd, query: request.query }),
              (found) => found.filter(({ name }) => name !== replTool),
            ),
          );
        const refusal = rejected.get(request.name);
        return refusal === undefined
          ? replied(
              Actions.call(ToolsApi.actions.run, {
                session,
                cwd,
                name: request.name,
                input: request.input,
              }),
            )
          : Effect.succeed<Reply>({ ok: false, error: refusal });
      };
      // A renamed repl tool reaches pico/repl/run through pico/tools; in its own session it would
      // wait forever for the cell that called it.
      yield* Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => {
          if (value.call.action !== ReplApi.actions.run.name || value.decision._tag !== "Continue")
            return Effect.succeed(value);
          const session: unknown = Object(value.decision.input).session;
          return Effect.succeed(
            value.call.chain.some(({ id }) => running.has(id) && running.get(id) === session)
              ? { call: value.call, decision: Decision.block(replRejected) }
              : value,
          );
        },
        { stage: "extend" },
      );
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) => Effect.succeed({ ...exposed, groups: [...exposed.groups, replGroup] }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.archived,
        (value) => Effect.as(value.archived ? end(value.session) : Effect.void, value),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (value) =>
          Effect.as(
            Effect.andThen(
              end(value.session),
              Effect.sync(() => {
                lost.delete(value.session);
                locks.delete(value.session);
              }),
            ),
            value,
          ),
        { stage: "extend" },
      );
      return {
        run: {
          run: ({ code, reset, timeout = defaultTimeout, cwd, session }, call) =>
            Effect.gen(function* () {
              const epoch = epochOf(session);
              running.set(call.id, session);
              return yield* lockOf(session).withPermit(
                Effect.gen(function* () {
                  const previous = kernels.get(session);
                  if (previous !== undefined && (reset === true || previous.ending() !== undefined))
                    yield* stop(session, previous);
                  const live = kernels.get(session);
                  const kernel =
                    live ??
                    (yield* Effect.mapError(spawnKernel(cwd), (message) =>
                      ActionFailed.failed(startText(cwd, message)),
                    ));
                  if (epochs.get(session) !== epoch) {
                    if (live === undefined) kernel.kill();
                    return yield* Effect.fail(ActionFailed.failed(goneText));
                  }
                  kernels.set(session, kernel);
                  const restarted = live === undefined ? lost.get(session) : undefined;
                  lost.delete(session);
                  const cell = yield* runCell(
                    kernel,
                    ++cells,
                    code,
                    timeout,
                    serve(session, cwd),
                  ).pipe(Effect.onInterrupt(() => stop(session, kernel)));
                  if (cell.ended._tag === "TimedOut" || cell.ended._tag === "Exited")
                    yield* stop(session, kernel);
                  const text = cellText({ lost: restarted, ...cell });
                  return cell.ended._tag === "Ok"
                    ? text
                    : yield* Effect.fail(ActionFailed.failed(text));
                }),
              );
            }).pipe(Effect.ensuring(Effect.sync(() => running.delete(call.id)))),
        },
      };
    }),
});

export default repl;
