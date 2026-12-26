// What the tests of pico/sessions/settled share: asUi with a count of the SQL statements the
// plugins run, a call that shows settled still waits, and pico/loop with its notify held.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Tracer from "effect/Tracer";
import * as TestClock from "effect/testing/TestClock";
import type { Script } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import type { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import type { Seq, SessionId } from "@usepico/transcript/api";
import {
  asUi as asUiUncounted,
  type Gate,
  type Options,
  R1,
  readAll,
  type ScriptedModels,
  spawnDirectly,
  through,
  W1,
  WorkApi,
} from "./sessions.ts";

let statements = 0;

const countingStatements = Tracer.make({
  span: (options) => {
    if (options.name === "sqlite") statements += 1;
    return new Tracer.NativeSpan(options);
  },
});

export const asUi = <A>(
  dir: string,
  models: ScriptedModels,
  script: Script<A>,
  options: Options = {},
) => Effect.withTracer(asUiUncounted(dir, models, script, options), countingStatements);

// Waits until the plugins run no SQL statement for 200 turns, and answers how many they ran so far.
export const quiet = Effect.gen(function* () {
  while (true) {
    const before = statements;
    yield* Effect.repeat(Effect.yieldNow, { times: 200 });
    if (statements === before) return before;
  }
});

export const begin = (session: SessionId, id = W1) =>
  Actions.call(WorkApi.actions.begin, { id, session });

export const end = (report: string, id = W1) => Actions.call(WorkApi.actions.end, { id, report });

export const settled = (after: Seq, timeout = 60, session = R1) =>
  Actions.call(SessionsApi.actions.settled, { session, after, timeout });

// Calls settled with a timeout of a second, lets it finish all it does without waiting, and only then
// lets the second pass, so TimedOut means that it looked and still waits.
export const settledInASecond = (after: Seq) =>
  Effect.gen(function* () {
    const calling = yield* Effect.forkChild(settled(after, 1));
    yield* quiet;
    yield* TestClock.adjust(Duration.seconds(1));
    return yield* Fiber.join(calling);
  });

export const seqOf = <E, R>(
  sending: Effect.Effect<typeof LoopApi.actions.send.output.Type, E, R>,
) =>
  Effect.flatMap(sending, (sent) =>
    sent._tag === "NoSession" ? Effect.die("no session") : Effect.succeed(sent.seq),
  );

export const lastRunEnded = (session: SessionId) =>
  Effect.map(
    readAll(session),
    (entries) => entries.findLast(({ kind }) => kind.startsWith("run-"))?.kind === "run-end",
  );

type Notify = Effect.Success<ReturnType<typeof loop.setup>>["notify"]["run"];

// pico/loop, whose notify is what replaced makes of the real one.
export const replacedNotify = (replaced: (notify: Notify) => Notify): typeof loop => ({
  ...loop,
  setup: (settings) =>
    Effect.map(loop.setup(settings), (handlers) => ({
      ...handlers,
      notify: { run: replaced(handlers.notify.run) },
    })),
});

// pico/loop, except that each notify completes the gate's reached and waits until the test completes
// release before it runs.
export const gatedNotify = (gate: Gate) =>
  replacedNotify((notify) => (input, call) => through(gate, call.by)(call.by, notify(input, call)));

// pico/loop, except that each notify writes its notice, completes the gate's reached and waits until
// the test completes release before it answers.
export const slowNotifyAnswer = (gate: Gate) =>
  replacedNotify(
    (notify) => (input, call) =>
      Effect.tap(notify(input, call), () => through(gate, call.by)(call.by, Effect.void)),
  );

// Starts a child of parent without the parent's model.
export const spawnedBy = (parent: SessionId, cwd: string) =>
  Effect.flatMap(spawnDirectly({ prompt: "Run the tests", cwd, session: parent }), (spawned) =>
    spawned._tag === "Spawned" ? Effect.succeed(spawned.session) : Effect.die("no child"),
  );
