import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import * as Ref from "effect/Ref";
import { PluginName, type StartProblem } from "@usepico/kernel-api";
import type { HostPlugin } from "./host-plugin.ts";
import type { Plan } from "./plan.ts";

// The one plugin pico does not run without when it is on: it takes denied tools away from sessions.
const mustStart = { package: "@usepico/profiles", name: PluginName.make("pico/profiles") } as const;

type Setup =
  | { readonly _tag: "NotRun" }
  | { readonly _tag: "Running" }
  | { readonly _tag: "Done" }
  | { readonly _tag: "Failed"; readonly message: string };

export interface StartGuard {
  // The plugin as given, or with its setup recorded when pico does not run without it.
  readonly watch: (plugin: HostPlugin) => HostPlugin;
  // What this start decided for the plugins, which `problems` reads.
  readonly planned: (plan: Plan) => Effect.Effect<void>;
  // The start-check problems of this start. Empty while the plugin is off by choice of pico.toml or
  // because a plugin it requires is off, since its setup then never runs.
  readonly problems: Effect.Effect<ReadonlyArray<StartProblem>>;
}

const refusal = (reason: string): StartProblem => ({
  plugins: [mustStart.name],
  message: `${mustStart.name} is on but did not start: ${reason}. pico does not run without it, so that no session gets a tool its profile denies.`,
});

const ended = (exit: Exit.Exit<unknown, unknown>): Setup =>
  exit._tag === "Success"
    ? { _tag: "Done" }
    : Cause.hasInterruptsOnly(exit.cause)
      ? { _tag: "Running" }
      : {
          _tag: "Failed",
          message: Cause.prettyErrors(exit.cause)
            .map((error) => error.message)
            .join("; "),
        };

export const makeStartGuard = (): StartGuard => {
  const setup = Ref.makeUnsafe<Setup>({ _tag: "NotRun" });
  const planned = Ref.makeUnsafe<Plan | undefined>(undefined);
  return {
    watch: (plugin) => {
      if (plugin.package !== mustStart.package) return plugin;
      const { definition } = plugin;
      return {
        ...plugin,
        definition: {
          ...definition,
          setup: () =>
            Ref.set(setup, { _tag: "Running" }).pipe(
              Effect.andThen(definition.setup()),
              Effect.onExit((exit) => Ref.set(setup, ended(exit))),
            ),
        },
      };
    },
    planned: (plan) => Ref.set(planned, plan),
    problems: Effect.gen(function* () {
      const plan = yield* Ref.get(planned);
      const unloaded = plan?.unloaded.find((off) => off.package === mustStart.package);
      if (unloaded?.problem === true) return [refusal(unloaded.reason)];
      const starts = plan?.plugins.some(
        ({ plugin, decision }) => plugin.package === mustStart.package && decision._tag === "Start",
      );
      if (starts !== true) return [];
      const state = yield* Ref.get(setup);
      if (state._tag === "Failed") return [refusal(`its setup failed: ${state.message}`)];
      if (state._tag === "Running") return [refusal("its setup did not finish in time")];
      return [];
    }),
  };
};
