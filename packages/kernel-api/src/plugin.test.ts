import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Action, Hook, Plugin } from "@pico/kernel-api";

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
    expect(Compaction.hooks["summary-prompt"]).toMatchObject({
      name: "compaction.summary-prompt",
      plugin: "pico/compaction",
    });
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

  it("binds each action to its plugin and kind, not streaming and with no timeout unless the spec says so", () => {
    const Job = Plugin.api("pico/job", {
      actions: {
        list: Action.query({ description: "List jobs.", output: Empty }),
        cancel: Action.command({
          description: "Cancel a job.",
          timeout: Duration.minutes(1),
          output: Empty,
        }),
        lines: Action.query({ description: "Follow job lines.", stream: true, output: Empty }),
      },
    });
    expect(Job.id).toBe("pico/job");
    expect(Job.actions.list).toMatchObject({
      name: "job_list",
      plugin: "pico/job",
      kind: "query",
      description: "List jobs.",
      stream: false,
      timeout: undefined,
    });
    expect(Job.actions.cancel).toMatchObject({
      name: "job_cancel",
      plugin: "pico/job",
      kind: "command",
      description: "Cancel a job.",
      stream: false,
      timeout: Duration.minutes(1),
    });
    expect(Job.actions.lines).toMatchObject({
      plugin: "pico/job",
      kind: "query",
      stream: true,
      timeout: undefined,
    });
  });

  it("rejects an id, a key or a name that the compiler could not see", () => {
    const id: string = "Pico/Job";
    const key: string = "log_entries";
    const name: string = "job.list";
    for (const each of [id, "job"])
      expect(() => Plugin.api(each, {})).toThrow(/<scope>\/<name> in lowercase kebab/);
    expect(() =>
      Plugin.api("pico/automation", {
        // @ts-expect-error a computed key is a type error; this pins the runtime check behind it
        actions: { [key]: Action.query({ description: "x", output: Empty }) },
      }),
    ).toThrow(/lowercase kebab/);
    expect(() =>
      // @ts-expect-error a computed key is a type error; this pins the runtime check behind it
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
          // @ts-expect-error a computed key is a type error; this pins the runtime check behind it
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
        new Error(
          `job_list: its input must have "type": "object" at its JSON Schema root, but the root has ${root}`,
        ),
      );
    }
    expect(
      Plugin.api("pico/job", {
        actions: { list: Action.query({ description: "List jobs.", output: Empty }) },
      }).actions.list.name,
    ).toBe("job_list");
  });
  it("binds an action that leaves input out to one that takes only {}, and names what it got instead", () => {
    const { input } = Plugin.api("pico/job", {
      actions: { list: Action.query({ description: "List jobs.", output: Empty }) },
    }).actions.list;
    const decode = Schema.decodeUnknownResult(input);
    expect(Result.getOrThrow(decode({}))).toEqual({});
    const rejections = [
      [{ status: "running", limit: 3 }, "it takes no fields, and it got status, limit"],
      [[], "it takes {}, and it got []"],
      ["all", 'it takes {}, and it got "all"'],
      [null, "it takes {}, and it got null"],
      [10n, "it takes {}, and it got 10n"],
    ] as const;
    for (const [value, message] of rejections) {
      const issue = Result.getFailure(decode(value));
      expect(Option.map(issue, (error) => error.message)).toEqual(Option.some(message));
    }
    expect(Schema.toJsonSchemaDocument(input).schema).toEqual({
      type: "object",
      additionalProperties: false,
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

  it("keeps the settings a definition gives, and hands them to its setup", () => {
    const Clock = Plugin.api("pico/clock", {});
    const settings = Schema.Struct({ zone: Schema.String });
    const received: Array<unknown> = [];
    const setup = (given: typeof settings.Type) => {
      received.push(given);
      return Effect.void;
    };
    const defined = Plugin.define(Clock, { settings, setup });
    expect(defined.settings).toBe(settings);
    expect(Plugin.define(Clock, { setup: () => Effect.void }).settings).toBeUndefined();
    expect(Effect.isEffect(defined.setup({ zone: "America/Vancouver" }))).toBe(true);
    expect(received).toEqual([{ zone: "America/Vancouver" }]);
  });

  it("keeps the plugins a definition requires, and requires none when it lists none", () => {
    const Browser = Plugin.api("pico/browser", {});
    const Tabs = Plugin.api("pico/tabs", {});
    const setup = () => Effect.void;
    expect(Plugin.define(Tabs, { setup }).requires).toEqual([]);
    expect(Plugin.define(Tabs, { requires: [Browser], setup }).requires).toEqual([Browser]);
  });
});
