import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Action, Hook, Plugin } from "@pico/plugin-api";

const Empty = Schema.Struct({});

describe("Plugin.api", () => {
  it("names each action <name>_<key> and each hook <name>.<key>", () => {
    const Job = Plugin.api("pico/job", {
      actions: { list: Action.query({ description: "List jobs.", input: Empty, output: Empty }) },
    });
    const Automation = Plugin.api("pico/automation", {
      actions: {
        "log-entries": Action.query({ description: "Log lines.", input: Empty, output: Empty }),
      },
    });
    const Compaction = Plugin.api("pico/compaction", {
      hooks: { "summary-prompt": Hook.define(Schema.String) },
    });
    expect(Job.actions.list.name).toBe("job_list");
    expect(Automation.actions["log-entries"].name).toBe("automation_log-entries");
    expect(Compaction.hooks["summary-prompt"].name).toBe("compaction.summary-prompt");
  });

  it("uses an action's own name in place of the derived one", () => {
    const Workspace = Plugin.api("pico/workspace", {
      actions: {
        read: Action.query({
          name: "read",
          description: "Read a file.",
          input: Empty,
          output: Empty,
        }),
      },
    });
    expect(Workspace.actions.read.name).toBe("read");
  });

  it("defaults an action to deferred, sessionless and not replay-safe", () => {
    const Job = Plugin.api("pico/job", {
      actions: {
        list: Action.query({ description: "List jobs.", input: Empty, output: Empty }),
        cancel: Action.command({
          description: "Cancel a job.",
          expose: "eager",
          session: true,
          replaySafe: true,
          timeout: Duration.minutes(1),
          input: Empty,
          output: Empty,
        }),
      },
    });
    expect(Job.id).toBe("pico/job");
    expect(Job.actions.list).toMatchObject({
      plugin: "pico/job",
      kind: "query",
      expose: "deferred",
      session: false,
      replaySafe: false,
      delegates: false,
      timeout: undefined,
    });
    expect(Job.actions.cancel).toMatchObject({
      plugin: "pico/job",
      kind: "command",
      expose: "eager",
      session: true,
      replaySafe: true,
      delegates: false,
      timeout: Duration.minutes(1),
    });
  });

  it("rejects an id, a key or a name that the compiler could not see", () => {
    const id: string = "Pico/Job";
    const key: string = "log_entries";
    const name: string = "job.list";
    expect(() => Plugin.api(id, {})).toThrow(/<scope>\/<name> in lowercase kebab/);
    expect(() =>
      Plugin.api("pico/automation", {
        actions: { [key]: Action.query({ description: "x", input: Empty, output: Empty }) },
      }),
    ).toThrow(/lowercase kebab/);
    expect(() =>
      Plugin.api("pico/automation", { hooks: { [key]: Hook.define(Schema.String) } }),
    ).toThrow(/lowercase kebab/);
    expect(() =>
      Plugin.api("pico/job", {
        actions: { list: Action.query({ name, description: "x", input: Empty, output: Empty }) },
      }),
    ).toThrow(/<kebab> or <kebab>_<kebab>/);
  });

  it("rejects a bad key on an action that names itself", () => {
    for (const key of ["bad.key", "bad_key"] as ReadonlyArray<string>) {
      expect(() =>
        Plugin.api("pico/workspace", {
          actions: {
            [key]: Action.query({ name: "read", description: "x", input: Empty, output: Empty }),
          },
        }),
      ).toThrow(/lowercase kebab/);
    }
  });

  it("rejects a command that is replay-safe and delegates", () => {
    const run = Action.command({
      description: "Run code that calls actions by name.",
      delegates: true,
      // @ts-expect-error the compiler rejects it as well
      replaySafe: true,
      input: Empty,
      output: Empty,
    });
    expect(() => Plugin.api("pico/repl", { actions: { run } })).toThrow(
      /repl_run: a command that delegates is not replaySafe/,
    );
    const safe = Action.command({
      description: "Run code that calls actions by name.",
      delegates: true,
      input: Empty,
      output: Empty,
    });
    expect(Plugin.api("pico/repl", { actions: { run: safe } }).actions.run).toMatchObject({
      replaySafe: false,
      delegates: true,
    });
  });
});
