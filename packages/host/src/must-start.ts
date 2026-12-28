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

// Records how the setup of the plugin pico does not run without ends, and decides at the boot steps.
export const makeMustStart = () => {
  const setup = Ref.makeUnsafe<Setup>({ _tag: "NotRun" });
  // The kernel yields the next boot step after it has finished with the plugin's setup or given up on
  // it at the time limit, so the first step after the setup began holds what the kernel saw.
  const seen = Ref.makeUnsafe<Setup | undefined>(undefined);
  return {
    watch: (plugin: HostPlugin): HostPlugin => {
      if (plugin.package !== mustStart.package) return plugin;
      const { definition } = plugin;
      return {
        ...plugin,
        definition: {
          ...definition,
          setup: () =>
            Ref.set(setup, { _tag: "Running" }).pipe(
              Effect.andThen(Effect.suspend(() => definition.setup())),
              Effect.onExit((exit) => Ref.set(setup, ended(exit))),
            ),
        },
      };
    },
    onStep: Effect.gen(function* () {
      if ((yield* Ref.get(seen)) !== undefined) return;
      const state = yield* Ref.get(setup);
      if (state._tag !== "NotRun") yield* Ref.set(seen, state);
    }),
    // Empty while the plugin is off by choice of pico.toml or because a plugin it requires is off,
    // since its setup then never runs.
    problems: (plan: Plan): Effect.Effect<ReadonlyArray<StartProblem>> =>
      Effect.gen(function* () {
        const unloaded = plan.unloaded.find((off) => off.package === mustStart.package);
        if (unloaded?.problem === true) return [refusal(unloaded.reason)];
        const state = yield* Ref.get(seen);
        if (state?._tag === "Failed") return [refusal(`its setup failed: ${state.message}`)];
        if (state?._tag === "Running") return [refusal("its setup did not finish in time")];
        return [];
      }),
  };
};
