import type * as Cause from "effect/Cause";
import * as EffectContext from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type {
  Context,
  ContextHook,
  Entry,
  HandlerOptions,
  HandlerServices,
  PluginId,
} from "@pico/plugin-api";
import { hookTimeout } from "./hook-timeout.ts";
import { withOwnServices } from "./own-services.ts";

export interface ContextRegistration {
  readonly owner: PluginId;
  readonly hook: ContextHook;
  readonly options: HandlerOptions;
  readonly services: EffectContext.Context<HandlerServices>;
}

export const InContextHook = EffectContext.Reference<{ readonly running: boolean }>(
  "@pico/core/InContextHook",
  { defaultValue: () => ({ running: false }) },
);

const run = (
  registration: ContextRegistration,
  step: keyof ContextHook,
  previous: Context,
  hook: () => Effect.Effect<Context, unknown, HandlerServices>,
): Effect.Effect<Context> =>
  Effect.suspend(() => {
    const keep = (cause: Cause.Cause<unknown>) =>
      Effect.logWarning(
        `the context.${step} hook of ${registration.owner} failed; the Context keeps what it had before the hook`,
        cause,
      ).pipe(Effect.annotateLogs({ plugin: registration.owner }), Effect.as(previous));
    const timeout = registration.options.timeout ?? hookTimeout;
    const marker = { running: true };
    return Effect.suspend(hook).pipe(
      withOwnServices(registration.services),
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () => Effect.fail(`it ran longer than ${Duration.format(timeout)}`),
      }),
      Effect.provideService(InContextHook, marker),
      Effect.ensuring(Effect.sync(() => (marker.running = false))),
      Effect.catchCause(keep),
    );
  });

export const runInit = (
  hooks: ReadonlyArray<ContextRegistration>,
  context: Context,
): Effect.Effect<Context> =>
  Effect.reduce(
    hooks,
    () => context,
    (previous, registration) =>
      run(registration, "init", previous, () => registration.hook.init(previous)),
  );

export const runEntry = (
  hooks: ReadonlyArray<ContextRegistration>,
  context: Context,
  entry: Entry,
): Effect.Effect<Context> =>
  Effect.reduce(
    hooks,
    () => context,
    (previous, registration) =>
      run(registration, "entry", previous, () => registration.hook.entry(previous, entry)),
  );
