import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ProfilesApi } from "@usepico/profiles/api";
import { called, said, toolNamesIn } from "@usepico/pi/testing";
import { ToolsApi } from "@usepico/tools/api";
import {
  appending,
  assign,
  tempDir,
  kitPlugin,
  notesPlugin,
  profileOf,
  S1,
  S2,
  ShellApi,
  shellPlugin,
  toolResults,
  turn,
  withKernel,
} from "../test/profiles.ts";

const settings = {
  profiles: { worker: { deny: ["acme/shell/*"] }, reviewer: { allow: ["acme/notes/read"] } },
};

describe("assign and of", () => {
  it.effect(
    "assign answers ProfileNotFound with the names defined now for a name none has, and keeps the profile the session had",
    () =>
      Effect.gen(function* () {
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          settings,
          [kitPlugin(appending({ name: "acme/ro", allow: [] }))],
          Effect.gen(function* () {
            const unknown = yield* assign(S1, "nope");
            const none = yield* profileOf(S1);
            yield* assign(S2, "worker");
            return { unknown, none, kept: yield* assign(S2, "nope"), had: yield* profileOf(S2) };
          }),
        );
        expect(result).toStrictEqual({
          unknown: {
            _tag: "ProfileNotFound",
            profile: "nope",
            known: ["acme/ro", "reviewer", "worker"],
          },
          none: null,
          kept: {
            _tag: "ProfileNotFound",
            profile: "nope",
            known: ["acme/ro", "reviewer", "worker"],
          },
          had: "worker",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a later assign replaces the session's profile, and the profile it answers and the tools it filters survive a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* withKernel(
          dir,
          [],
          settings,
          [],
          Effect.gen(function* () {
            yield* assign(S1, "worker");
            yield* assign(S1, "reviewer");
            return yield* profileOf(S1);
          }),
        );
        expect(first.result).toBe("reviewer");
        const { result, bodies } = yield* withKernel(
          dir,
          [[said("好")]],
          settings,
          [notesPlugin, shellPlugin().definition],
          Effect.andThen(turn(S1, 1), profileOf(S1)),
        );
        expect(result).toBe("reviewer");
        expect(toolNamesIn(bodies[0])).toStrictEqual(["notes_read"]);
      }).pipe(Effect.scoped),
  );

  it.effect.each([
    ["deny after a profile with no rules", {}, { deny: ["acme/shell/*"] }],
    ["off after a profile with no rules", {}, { off: [ShellApi.name] }],
    [
      "off after a profile that denies the tool",
      { deny: ["acme/shell/*"] },
      { off: [ShellApi.name] },
    ],
  ] as const)(
    "a later assign that returns while a tool call waits for the profiles applies to that call: %s",
    ([, first, later]) =>
      Effect.gen(function* () {
        const waiting = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        // Once a request has its tools, acme/gate holds the run of define that filters the tool call's.
        let requested = false;
        let armed = false;
        const gate = Plugin.define(Plugin.api("acme/gate", {}), {
          requires: [ProfilesApi, LoopApi, ToolsApi],
          setup: () =>
            Effect.gen(function* () {
              yield* Hooks.on(
                ProfilesApi.hooks.define,
                (all) => {
                  if (!armed) return Effect.succeed(all);
                  armed = false;
                  return Effect.as(
                    Effect.andThen(Deferred.succeed(waiting, undefined), Deferred.await(go)),
                    all,
                  );
                },
                { stage: "extend" },
              );
              yield* Hooks.on(
                LoopApi.hooks.request,
                (request) => Effect.sync(() => ((requested = true), request)),
                { stage: "final" },
              );
              yield* Hooks.on(
                ToolsApi.hooks.expose,
                (exposed) => Effect.sync(() => ((armed = requested), exposed)),
                { stage: "extend" },
              );
            }),
        });
        const shell = shellPlugin();
        const { result } = yield* withKernel(
          yield* tempDir,
          [[called("call_1", "shell_run", {})], [said("好")]],
          { profiles: { first, later } },
          [gate, notesPlugin, shell.definition],
          Effect.gen(function* () {
            yield* assign(S1, "first");
            const running = yield* Effect.forkChild(turn(S1, 1));
            yield* Deferred.await(waiting);
            expect(yield* assign(S1, "later")).toStrictEqual({ _tag: "Assigned" });
            yield* Deferred.succeed(go, undefined);
            return yield* Fiber.join(running);
          }),
        );
        expect(shell.ran()).toBe(0);
        expect(toolResults(result)).toStrictEqual([
          expect.objectContaining({ call: "call_1", failed: true }),
        ]);
      }).pipe(Effect.scoped),
  );
});
