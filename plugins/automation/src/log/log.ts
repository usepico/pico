import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Logger from "effect/Logger";
import * as Semaphore from "effect/Semaphore";
import { type Line, lineLimit } from "../api.ts";
import type { NewLine } from "./store.ts";
import type { Retried } from "../retried.ts";
import type { StepKey, Store } from "../store.ts";

// How many lines wait while they cannot be saved. Those that come then are dropped.
const waitingLimit = 10_000;

interface LineSource extends Pick<NewLine, "execution" | "step" | "attempt"> {
  // How often each line is kept already that this run of the body has not logged yet.
  readonly kept: Map<string, number>;
}

// Marks the fibers of a body and of its steps. The kernel hands a caller's loggers to the action it
// calls, but not this.
export const Source = Context.Reference<LineSource | undefined>("pico/automation/Source", {
  defaultValue: () => undefined,
});

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

const cut = (text: string) => {
  if (text.length <= lineLimit) return text;
  const end = isHighSurrogate(text.charCodeAt(lineLimit - 1)) ? lineLimit - 1 : lineLimit;
  return `${text.slice(0, end)}…${text.length - end} chars truncated…`;
};

const textOf = (message: unknown, cause: Cause.Cause<unknown>) => {
  const said = (Array.isArray(message) ? message : [message])
    .map((part) => (typeof part === "string" ? part : Formatter.format(part)))
    .join(" ");
  if (cause.reasons.length === 0) return cut(said);
  return cut(said === "" ? Cause.pretty(cause) : `${said}\n${Cause.pretty(cause)}`);
};

const keyOf = ({ level, text }: Pick<Line, "level" | "text">) => `${level} ${text}`;

const counted = (lines: ReadonlyArray<Pick<Line, "level" | "text">>) => {
  const counts = new Map<string, number>();
  for (const key of lines.map(keyOf)) counts.set(key, (counts.get(key) ?? 0) + 1);
  return counts;
};

// Keeps what bodies and their steps log. Saving a line is tried again with the next ones, and neither
// fails nor holds up an execution.
export const openLog = (store: Store, retried: Retried) =>
  Effect.gen(function* () {
    let waiting: Array<NewLine> = [];
    let dropped = 0;
    const turn = yield* Semaphore.make(1);
    const reportDropped = Effect.suspend(() => {
      if (dropped === 0) return Effect.void;
      const lines = dropped;
      dropped = 0;
      return Effect.logWarning(
        `pico/automation dropped ${lines} lines that executions logged, since ${waitingLimit} waited to be saved already`,
      );
    });
    const flush = Effect.suspend(() => {
      const lines = [...waiting];
      if (lines.length === 0) return Effect.void;
      return store.addLines(lines).pipe(
        Effect.andThen(
          Effect.sync(() => {
            waiting = waiting.slice(lines.length);
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("pico/automation could not save what an execution logged", cause),
        ),
        Effect.andThen(reportDropped),
      );
    }).pipe(Effect.provideService(Source, undefined));
    const save = flush.pipe(turn.withPermits(1), Effect.uninterruptible);
    // What the body logged in its runs so far. No line is saved between the read and the look at those
    // that wait, or it would count twice or not at all.
    const keptOf = (execution: string) =>
      Effect.gen(function* () {
        yield* Effect.uninterruptible(flush);
        const saved = yield* store.bodyLines(execution);
        return counted([
          ...saved,
          ...waiting.filter((line) => line.execution === execution && line.step === null),
        ]);
      }).pipe(turn.withPermits(1), retried);
    yield* Effect.addFinalizer(() => save);
    yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.sleep("1 second"), save)));
    const keep = Logger.make<unknown, void>(({ fiber, date, logLevel, message, cause }) => {
      const source = fiber.getRef(Source);
      if (source === undefined) return;
      const { kept, ...from } = source;
      // Effect types the level of a line as every level a logger can be set to, All and None too.
      const level = logLevel as Line["level"];
      const line = { ...from, at: date.getTime(), level, text: textOf(message, cause) };
      const key = keyOf(line);
      const times = kept.get(key) ?? 0;
      if (times > 0) kept.set(key, times - 1);
      else if (waiting.length < waitingLimit) waiting.push(line);
      else dropped++;
    });
    return {
      save,
      // A body runs again from its top after each wait and each restart, and logs the same lines again.
      ofBody: <A, E, R>(execution: string, body: Effect.Effect<A, E, R>) =>
        keptOf(execution).pipe(
          Effect.flatMap((kept) =>
            Effect.provideService(body, Source, { execution, step: null, attempt: null, kept }),
          ),
          Effect.updateService(Logger.CurrentLoggers, (all) => new Set([...all, keep])),
        ),
      ofStep: <A, E, R>({ execution, name, attempt }: StepKey, work: Effect.Effect<A, E, R>) =>
        Effect.provideService(work, Source, { execution, step: name, attempt, kept: new Map() }),
    };
  });
