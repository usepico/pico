import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";
import type { Script } from "@usepico/kernel/testing";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { said, toolNamesIn } from "@usepico/pi/testing";
import { ProfilesApi } from "@usepico/profiles/api";
import { ToolsApi } from "@usepico/tools/api";
import {
  appending,
  assign,
  tempDir,
  kitPlugin,
  notesPlugin,
  S1,
  S2,
  ShellApi,
  shellPlugin,
  turn,
  untilSleeping,
  warningsInto,
  withKernel,
} from "../test/profiles.ts";

const notice = (profile: string) => ({
  priority: 160,
  text: `This session's profile ${profile} is not defined now, so it has no tools. Tell the user.`,
});

const readOnly = { name: "acme/ro", allow: ["acme/notes/*"], deny: ["acme/notes/write"] };

const withTools = [notesPlugin, shellPlugin().definition];

// acme/kit, whose define handler never returns: from the start, or from the first expose hook on, and
// completes hanging when it starts to wait.
const hangingKit = (when: "always" | "while filtering") =>
  Effect.gen(function* () {
    const hanging = yield* Deferred.make<void>();
    let hangs = when === "always";
    const definition = Plugin.define(Plugin.api("acme/kit", {}), {
      requires: [ProfilesApi, ToolsApi],
      setup: () =>
        Effect.gen(function* () {
          yield* Hooks.on(
            ProfilesApi.hooks.define,
            (all) =>
              hangs
                ? Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never)
                : Effect.succeed(all),
            { stage: "extend" },
          );
          yield* Hooks.on(
            ToolsApi.hooks.expose,
            (exposed) => Effect.sync(() => ((hangs = true), exposed)),
            { stage: "extend" },
          );
        }),
    });
    return { definition, hanging };
  });

// Assigns S1 a profile that hides the tools of acme/shell and runs call, while each run of the define
// hook takes 2.9 seconds.
const waitingFor = <A>(call: Script<A>) =>
  Effect.gen(function* () {
    const passing = Effect.andThen(untilSleeping(2900), TestClock.adjust(2900));
    const patiently = <A>(script: Script<A>) =>
      Effect.flatMap(Effect.forkChild(script), (answer) =>
        Effect.raceFirst(Fiber.join(answer), Effect.forever(passing)),
      );
    return yield* withKernel(
      yield* tempDir,
      [[said("好")]],
      { profiles: { worker: { deny: ["acme/shell/*"] } } },
      [kitPlugin((all) => Effect.delay(Effect.succeed(all), 2900)), ...withTools],
      Effect.gen(function* () {
        yield* turn(S1, 1);
        yield* patiently(assign(S1, "worker"));
        return yield* patiently(call);
      }),
    );
  });

describe("the profiles plugins define", () => {
  it.effect(
    "filters like a pico.toml profile while the plugin that appends it is on, and leaves the session no tools and a notice while it is off",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const kit = kitPlugin(appending(readOnly));
        const on = yield* withKernel(
          dir,
          [[said("好")]],
          {},
          [kit, ...withTools],
          Effect.andThen(assign(S1, "acme/ro"), turn(S1, 1)),
        );
        expect(toolNamesIn(on.bodies[0])).toStrictEqual(["notes_read"]);
        expect(on.requests[0]?.system).toStrictEqual([]);
        const off = yield* withKernel(dir, [[said("好")]], {}, withTools, turn(S1, 2));
        expect(toolNamesIn(off.bodies[0])).toStrictEqual([]);
        expect(off.requests[0]?.system).toStrictEqual([notice("acme/ro")]);
        const back = yield* withKernel(dir, [[said("好")]], {}, [kit, ...withTools], turn(S1, 3));
        expect(toolNamesIn(back.bodies[0])).toStrictEqual(["notes_read"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "defines no profile of a name two profiles share: assign answers ProfileNotFound, a session assigned it before sees no tools and a notice, and one warning names it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const settings = { profiles: { worker: { deny: ["acme/shell/*"] } } };
        yield* withKernel(dir, [], settings, [], assign(S1, "worker"));
        const warnings: Array<string> = [];
        const { result, bodies, requests } = yield* withKernel(
          dir,
          [[said("好")], [said("好")]],
          settings,
          [kitPlugin(appending({ name: "worker" }, readOnly)), ...withTools],
          Effect.gen(function* () {
            const answer = yield* assign(S2, "worker");
            yield* turn(S1, 1);
            yield* turn(S1, 2);
            return answer;
          }),
        ).pipe(Effect.provide(warningsInto(warnings)));
        expect(result).toStrictEqual({
          _tag: "ProfileNotFound",
          profile: "worker",
          known: ["acme/ro"],
        });
        expect(toolNamesIn(bodies[0])).toStrictEqual([]);
        expect(requests.map(({ system }) => system)).toStrictEqual([
          [notice("worker")],
          [notice("worker")],
        ]);
        expect(warnings.filter((line) => line.startsWith("more than one profile"))).toStrictEqual([
          "more than one profile is named worker, so pico/profiles defines none of them; a session assigned worker has no tools",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that do not arrive within 3 seconds end the run of a session with a profile Failed before a request goes out, though a pico.toml profile is assigned to it, and a session without one runs",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const settings = { profiles: { worker: { off: [ShellApi.name] } } };
        yield* withKernel(dir, [], settings, [], assign(S1, "worker"));
        const { definition: hang, hanging } = yield* hangingKit("always");
        const run = yield* Effect.forkChild(
          withKernel(
            dir,
            [[said("好")]],
            settings,
            [hang, ...withTools],
            Effect.gen(function* () {
              yield* turn(S2, 1);
              return yield* turn(S1, 1);
            }),
          ),
        );
        yield* Deferred.await(hanging);
        yield* untilSleeping(3000);
        yield* TestClock.adjust("3 seconds");
        const { result, requests, bodies } = yield* Fiber.join(run);
        expect(result.at(-1)?.data).toStrictEqual({
          _tag: "Failed",
          error:
            "the hook pico/loop/plugins failed, because the handler of pico/profiles failed; the details are in pico's log",
        });
        expect(requests.map(({ session }) => session)).toStrictEqual([S2]);
        expect(bodies).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("that take 2.9 seconds to arrive reach pico/loop/render", () =>
    Effect.gen(function* () {
      const { result } = yield* waitingFor(Actions.call(LoopApi.actions.render, { session: S1 }));
      expect(result).toMatchObject({ tools: [{ name: "notes_read" }, { name: "notes_write" }] });
    }).pipe(Effect.scoped),
  );

  it.effect("that take 2.9 seconds to arrive reach pico/tools/search", () =>
    Effect.gen(function* () {
      const { result } = yield* waitingFor(
        Actions.call(ToolsApi.actions.search, {
          session: S1,
          cwd: "/tmp/w",
          query: "notes shell",
        }),
      );
      expect(result.map(({ name }) => name).toSorted()).toStrictEqual([
        "notes_read",
        "notes_write",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a session with a profile no tools when a define handler runs longer than 3 seconds while its tools are filtered, and shows one without a profile every tool",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const settings = { profiles: { worker: { deny: ["acme/shell/*"] } } };
        yield* withKernel(dir, [], settings, [], assign(S1, "worker"));
        const { definition: hang, hanging } = yield* hangingKit("while filtering");
        const run = yield* Effect.forkChild(
          withKernel(
            dir,
            [[said("好")], [said("好")]],
            settings,
            [hang, ...withTools],
            Effect.andThen(turn(S1, 1), turn(S2, 1)),
          ),
        );
        yield* Deferred.await(hanging);
        yield* untilSleeping(3000);
        yield* TestClock.adjust("3 seconds");
        const { bodies, requests } = yield* Fiber.join(run);
        expect(requests[0]?.system).toStrictEqual([]);
        expect(toolNamesIn(bodies[0])).toStrictEqual([]);
        expect(toolNamesIn(bodies[1])).toStrictEqual([
          "notes_read",
          "notes_write",
          "shell_run",
          "tool_search",
          "tool_run",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a session with a profile no tools when logging that the profiles did not arrive fails",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const settings = { profiles: { worker: { deny: ["acme/shell/*"] } } };
        yield* withKernel(dir, [], settings, [], assign(S1, "worker"));
        const { definition: hang, hanging } = yield* hangingKit("while filtering");
        const broken = Logger.layer([
          Logger.make<unknown, void>(({ message }) => {
            const text = String(Array.isArray(message) ? message[0] : message);
            if (text.includes("defines none")) throw new Error("the log file is full");
          }),
        ]);
        const run = yield* Effect.forkChild(
          withKernel(dir, [[said("好")]], settings, [hang, ...withTools], turn(S1, 1)).pipe(
            Effect.provide(broken),
          ),
        );
        yield* Deferred.await(hanging);
        yield* untilSleeping(3000);
        yield* TestClock.adjust("3 seconds");
        const { bodies } = yield* Fiber.join(run);
        expect(toolNamesIn(bodies[0])).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the pico.toml profiles when a define handler fails, and drops only its own",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          { profiles: { worker: {} } },
          [kitPlugin(appending({ name: "acme/bad", deny: ["shell"] }))],
          Effect.all([assign(S1, "worker"), assign(S2, "acme/bad")]),
        );
        expect(result).toStrictEqual([
          { _tag: "Assigned" },
          { _tag: "ProfileNotFound", profile: "acme/bad", known: ["worker"] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("lets a filter handler remove a pico.toml profile", () =>
    Effect.gen(function* () {
      const remover = kitPlugin(
        (all) => Effect.succeed(all.filter(({ name }) => name !== "worker")),
        "filter",
      );
      const { result } = yield* withKernel(
        yield* tempDir,
        [],
        { profiles: { worker: {} } },
        [remover],
        assign(S1, "worker"),
      );
      expect(result).toStrictEqual({ _tag: "ProfileNotFound", profile: "worker", known: [] });
    }).pipe(Effect.scoped),
  );
});
