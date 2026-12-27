import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, type ActionName, Hooks, Plugin } from "@usepico/kernel-api";
import { JobsApi, JobId } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { ToolsApi } from "@usepico/tools/api";
import { SessionId } from "@usepico/transcript/api";

const DriveApi = Plugin.api("acme/drive", {
  actions: {
    ask: Action.define({
      description: "Ask the user.",
      input: Schema.Struct({
        session: SessionId,
        slow: Schema.optionalKey(Schema.Boolean),
        hang: Schema.optionalKey(Schema.Boolean),
      }),
      output: Schema.String,
    }),
    look: Action.define({ description: "Look.", output: Schema.String }),
    login: Action.define({
      description: "Log in.",
      input: Schema.Struct({ session: SessionId, needed: Schema.Boolean }),
      output: Schema.String,
    }),
    outer: Action.define({
      description: "Ask through pico/tools/run.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.String,
    }),
    begin: Action.define({
      description: "Start a job.",
      input: Schema.Struct({ id: JobId, session: SessionId }),
      output: Schema.Null,
    }),
    finish: Action.define({
      description: "End a job.",
      input: Schema.Struct({ id: JobId }),
      output: Schema.Null,
    }),
    stop: Action.define({
      description: "Stop a job.",
      input: Schema.Struct({ job: JobId }),
      output: Schema.Null,
    }),
  },
});

const tool = (name: string, action: ActionName, context: ReadonlyArray<"session">) => ({
  tool: name,
  action,
  mode: "eager" as const,
  context: [...context],
});

export default Plugin.define(DriveApi, {
  requires: [ToolsApi, LoopApi, JobsApi],
  setup: () =>
    Effect.gen(function* () {
      const a = DriveApi.actions;
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) =>
          Effect.succeed([
            ...groups,
            {
              group: "drive",
              description: "Drive tools",
              tools: [
                tool("ask", a.ask.name, ["session"]),
                tool("look", a.look.name, []),
                tool("login", a.login.name, ["session"]),
                tool("outer", a.outer.name, ["session"]),
              ],
            },
          ]),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks["resume-tool-call"],
        (value) =>
          Effect.succeed(
            value.call.name === "ask"
              ? {
                  ...value,
                  result: { failed: false, text: "The question was shown before pico stopped." },
                }
              : value,
          ),
        { stage: "extend" },
      );
      const wait = (session: SessionId) =>
        Actions.call(LoopApi.actions["wait-for-user"], { session });
      return {
        ask: {
          run: ({ session, slow, hang }) =>
            Effect.gen(function* () {
              yield* wait(session);
              if (slow === true) yield* Effect.sleep("3 seconds");
              if (hang === true) return yield* Effect.never;
              return "Asked.";
            }),
        },
        look: { run: () => Effect.succeed("Looked.") },
        login: {
          run: ({ session, needed }) =>
            Effect.gen(function* () {
              if (needed) yield* wait(session);
              return needed ? "Log in at the page." : "Already logged in.";
            }),
        },
        outer: {
          run: ({ session }) =>
            Effect.map(
              Actions.call(ToolsApi.actions.run, {
                session,
                cwd: "/tmp",
                name: "ask",
                input: {},
              }),
              (out) => `outer got ${JSON.stringify(out)}`,
            ),
        },
        begin: {
          run: ({ id, session }) =>
            Effect.as(
              Actions.call(JobsApi.actions.start, {
                id,
                session,
                title: "scan",
                cancel: a.stop.name,
              }),
              null,
            ),
        },
        finish: {
          run: ({ id }) =>
            Effect.as(
              Actions.call(JobsApi.actions.finish, { id, state: "done", report: "scan finished" }),
              null,
            ),
        },
        stop: { run: () => Effect.succeed(null) },
      };
    }),
});
