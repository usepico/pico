import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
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
  readOnly,
  S1,
  S2,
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

const withTools = [notesPlugin, shellPlugin().definition];

// Assigns S1 a profile that hides the tools of acme/shell, starts pico again and runs call, while the
// define hook and acme/kit's handler of the session-tools hook take 2.9 seconds each.
const waitingFor = <A>(call: Script<A>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const settings = { profiles: { worker: { deny: ["acme/shell/*"] } } };
    yield* withKernel(
      dir,
      [[said("好")]],
      settings,
      withTools,
      Effect.andThen(turn(S1, 1), assign(S1, "worker")),
    );
    const slowly = <A>(value: A) => Effect.delay(Effect.succeed(value), 2900);
    const slow = Plugin.define(Plugin.api("acme/kit", {}), {
      requires: [ProfilesApi, ToolsApi],
      setup: () =>
        Effect.andThen(
          Hooks.on(ProfilesApi.hooks.define, slowly, { stage: "extend" }),
          Hooks.on(ToolsApi.hooks["session-tools"], slowly, { stage: "extend" }),
        ),
    });
    const passing = Effect.andThen(untilSleeping(2900), TestClock.adjust(2900));
    return yield* withKernel(
      dir,
      [],
      settings,
      [slow, ...withTools],
      Effect.flatMap(Effect.forkChild(call), (answer) =>
        Effect.raceFirst(Fiber.join(answer), Effect.forever(passing)),
      ),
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
    "that take 2.9 seconds to arrive reach pico/loop/render, though its tools take 2.9 more",
    () =>
      Effect.gen(function* () {
        const { result } = yield* waitingFor(Actions.call(LoopApi.actions.render, { session: S1 }));
        expect(result).toMatchObject({ tools: [{ name: "notes_read" }, { name: "notes_write" }] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that take 2.9 seconds to arrive reach pico/tools/search, though its tools take 2.9 more",
    () =>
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

  it.effect(
    "defines no profile of a name whose pico.toml profile is invalid, though a plugin defines one with that name",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          { profiles: { reader: { deny: ["acme/shell"] } } },
          [kitPlugin(appending({ name: "reader" }, readOnly))],
          assign(S1, "reader"),
        );
        expect(result).toStrictEqual({
          _tag: "ProfileNotFound",
          profile: "reader",
          known: ["acme/ro"],
        });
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
