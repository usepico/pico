import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Action, Hook, Plugin } from "@pico/plugin-api";

const Empty = Schema.Struct({});

describe("Plugin.api", () => {
  it("names each action <name>_<key> and each hook <name>.<key>", () => {
    const Job = Plugin.api("pico/job", {
      actions: { list: Action.query({ description: "List jobs.", output: Empty }) },
    });
    const Automation = Plugin.api("pico/automation", {
      actions: {
        "log-entries": Action.query({ description: "Log lines.", output: Empty }),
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
          output: Empty,
        }),
      },
    });
    expect(Workspace.actions.read.name).toBe("read");
  });

  it("defaults an action to deferred, sessionless, not replay-safe and not streaming", () => {
    const Job = Plugin.api("pico/job", {
      actions: {
        list: Action.query({ description: "List jobs.", output: Empty }),
        cancel: Action.command({
          description: "Cancel a job.",
          expose: "eager",
          session: true,
          replaySafe: true,
          timeout: Duration.minutes(1),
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
      stream: false,
      timeout: undefined,
    });
    expect(Job.actions.cancel).toMatchObject({
      plugin: "pico/job",
      kind: "command",
      expose: "eager",
      session: true,
      replaySafe: true,
      delegates: false,
      stream: false,
      timeout: Duration.minutes(1),
    });
  });

  it("binds a stream query as a query that streams, which is never offered to the model, whatever expose it got", () => {
    const spec = { description: "Each new log line.", stream: true, output: Empty } as const;
    const Log = Plugin.api("pico/log", {
      actions: {
        tail: Action.query(spec),
        follow: Action.query({ ...spec, ...({ expose: "eager" } as {}) }),
      },
    });
    const bound = { kind: "query", stream: true, expose: "never", timeout: undefined };
    expect(Log.actions.tail).toMatchObject(bound);
    expect(Log.actions.follow).toMatchObject(bound);
  });

  it("rejects an id, a key or a name that the compiler could not see", () => {
    const id: string = "Pico/Job";
    const key: string = "log_entries";
    const name: string = "job.list";
    expect(() => Plugin.api(id, {})).toThrow(/<scope>\/<name> in lowercase kebab/);
    expect(() =>
      Plugin.api("pico/automation", {
        actions: { [key]: Action.query({ description: "x", output: Empty }) },
      }),
    ).toThrow(/lowercase kebab/);
    expect(() =>
      Plugin.api("pico/automation", { hooks: { [key]: Hook.define(Schema.String) } }),
    ).toThrow(/lowercase kebab/);
    expect(() =>
      Plugin.api("pico/job", {
        actions: { list: Action.query({ name, description: "x", output: Empty }) },
      }),
    ).toThrow(/<kebab> or <kebab>_<kebab>/);
  });

  it("rejects a bad key on an action that names itself", () => {
    for (const key of ["bad.key", "bad_key"] as ReadonlyArray<string>) {
      expect(() =>
        Plugin.api("pico/workspace", {
          actions: {
            [key]: Action.query({ name: "read", description: "x", output: Empty }),
          },
        }),
      ).toThrow(/lowercase kebab/);
    }
  });

  it("rejects an input whose JSON Schema root is not an object, and names what the root has", () => {
    const loose: Schema.Codec<unknown, Schema.Json> = Empty;
    const either = Schema.Union([
      Schema.Struct({ id: Schema.String }),
      Schema.Struct({ title: Schema.String }),
    ]);
    const named = Schema.Struct({ id: Schema.String }).annotate({ identifier: "JobRef" });
    const roots: ReadonlyArray<readonly [Schema.Codec<unknown, Schema.Json>, string]> = [
      [loose, '"not"'],
      [Schema.String, '"type": "string"'],
      [either, '"anyOf"'],
      [named, '"$ref": "#/$defs/JobRef"'],
    ];
    for (const [input, root] of roots) {
      expect(() =>
        Plugin.api("pico/job", {
          actions: { list: Action.query({ description: "List jobs.", input, output: Empty }) },
        }),
      ).toThrow(
        `job_list: its input must have "type": "object" at its JSON Schema root, but the root has ${root}`,
      );
    }
    expect(
      Plugin.api("pico/job", {
        actions: { list: Action.query({ description: "List jobs.", output: Empty }) },
      }).actions.list.name,
    ).toBe("job_list");
  });

  it("rejects a command that is replay-safe and delegates", () => {
    const run = Action.command({
      description: "Run code that calls actions by name.",
      delegates: true,
      // @ts-expect-error the compiler rejects it as well
      replaySafe: true,
      output: Empty,
    });
    expect(() => Plugin.api("pico/repl", { actions: { run } })).toThrow(
      /repl_run: a command that delegates is not replaySafe/,
    );
    const safe = Action.command({
      description: "Run code that calls actions by name.",
      delegates: true,
      output: Empty,
    });
    expect(Plugin.api("pico/repl", { actions: { run: safe } }).actions.run).toMatchObject({
      replaySafe: false,
      delegates: true,
    });
  });
});

describe("Plugin.define", () => {
  it("turns a plugin on by default unless it says defaultEnabled: false", () => {
    const Browser = Plugin.api("pico/browser", {});
    const setup = () => Effect.void;
    expect(Plugin.define(Browser, { setup }).defaultEnabled).toBe(true);
    expect(Plugin.define(Browser, { defaultEnabled: false, setup }).defaultEnabled).toBe(false);
    expect(Plugin.define(Browser, { defaultEnabled: true, setup }).defaultEnabled).toBe(true);
  });
});
