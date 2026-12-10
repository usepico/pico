import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as References from "effect/References";
import * as Tracer from "effect/Tracer";

const runtimeReferences = Context.pick(
  Clock.Clock,
  Random.Random,
  Console.Console,
  References.Scheduler,
  References.MaxOpsBeforeYield,
  References.PreventSchedulerYield,
  References.CurrentLoggers,
  References.MinimumLogLevel,
  References.CurrentLogLevel,
  References.CurrentLogAnnotations,
  References.CurrentLogSpans,
  References.LogToStderr,
  References.UnhandledLogLevel,
  References.CurrentStackFrame,
  References.Tracer,
  References.TracerEnabled,
  References.TracerTimingEnabled,
  References.TracerSpanAnnotations,
  References.TracerSpanLinks,
  References.CurrentTraceLevel,
  References.MinimumTraceLevel,
  References.DisablePropagation,
  Tracer.ParentSpan,
);

export const withOwnServices =
  <R>(own: Context.Context<R>) =>
  <A, E>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E> =>
    Effect.updateContext(effect, (ambient: Context.Context<never>) =>
      Context.merge(runtimeReferences(ambient), own),
    );
