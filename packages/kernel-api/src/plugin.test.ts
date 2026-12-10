import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { Action, Hook, KernelApi, Plugin } from "@pico/kernel-api";

const Empty = Schema.Struct({});

describe("Plugin.api", () => {
  it("names each action and each hook <plugin name>/<key>", () => {
    const Job = Plugin.api("pico/job", {
      actions: { list: Action.query({ description: "List jobs.", output: Empty }) },
    });
    const Automation = Plugin.api("pico/automation", {
      actions: {
        "log-entries": Action.query({ description: "Log lines.", output: Empty }),
      },
    });
    const Compaction = Plugin.api("pico/compaction", {
      hooks: {
        "summary-prompt": Hook.define({
          description: "The prompt that asks for a summary.",
          value: Schema.String,
          onFailure: "skip",
        }),
      },
    });
    expect(Job.actions.list.name).toBe("pico/job/list");
    expect(Automation.actions["log-entries"].name).toBe("pico/automation/log-entries");
    expect(Compaction.hooks["summary-prompt"]).toMatchObject({
      name: "pico/compaction/summary-prompt",
      plugin: "pico/compaction",
    });
    expect(KernelApi.hooks["action-call"]).toMatchObject({
      name: "pico/kernel/action-call",
      plugin: "pico/kernel",
    });
    expect(KernelApi.hooks.started).toMatchObject({
      name: "pico/kernel/started",
      plugin: "pico/kernel",
    });
  });

  it("binds each hook to its plugin with the description, value and failure policy of its spec", () => {
    const Compaction = Plugin.api("pico/compaction", {
      hooks: {
        "summary-prompt": Hook.define({
          description: "The prompt that asks for a summary.",
          value: Schema.String,
          onFailure: "fail",
        }),
      },
    });
    expect(Compaction.hooks["summary-prompt"]).toEqual({
      name: "pico/compaction/summary-prompt",
      plugin: "pico/compaction",
      description: "The prompt that asks for a summary.",
      value: Schema.String,
      onFailure: "fail",
    });
  });

  it("describes pico/kernel/started with the rules its handlers follow", () => {
    const description = KernelApi.hooks.started.description;
    expect(description).toContain("Runs once, after every plugin's setup has returned.");
    expect(description).toContain(
      "A handler has the usual hook timeout of 10 seconds, so fork long work into the setup's scope instead of running it in the handler.",
    );
  });

  it("describes pico/kernel/action-call with the rules its handlers follow", () => {
    const description = KernelApi.hooks["action-call"].description;
    expect(description).toContain("Once a handler returns Block, no later handler runs.");
    expect(description).toContain("The call is frozen, and a call a handler returns is ignored.");
    expect(description).toContain(
      "A handler that fails, writes to the call, runs past its timeout of 10 seconds unless it sets one, or returns a value this schema rejects denies the call too.",
    );
    expect(description).toContain(
      "The handlers of the plugin that makes the call do not run for it.",
    );
    expect(description).toContain(
      "A call a handler makes runs under the parent of the call it checks, or as a root when that call has no parent.",
    );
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
    expect(Job.name).toBe("pico/job");
    expect(Job.actions.list).toMatchObject({
      name: "pico/job/list",
      plugin: "pico/job",
      kind: "query",
      description: "List jobs.",
      stream: false,
      timeout: undefined,
    });
    expect(Job.actions.cancel).toMatchObject({
      name: "pico/job/cancel",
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

  it("rejects a name or a key that the compiler could not see", () => {
    const name: string = "Pico/Job";
    for (const each of [name, "job", "pico/job/list"])
      expect(() => Plugin.api(each, {})).toThrow(/<scope>\/<name> in lowercase kebab/);
    const keys: ReadonlyArray<string> = [
      "log_entries",
      "logEntries",
      "log.entries",
      "log/entries",
      "",
    ];
    for (const key of keys) {
      expect(() =>
        Plugin.api("pico/automation", {
          // @ts-expect-error a computed key is a type error; this pins the runtime check behind it
          actions: { [key]: Action.query({ description: "x", output: Empty }) },
        }),
      ).toThrow(/lowercase kebab/);
      expect(() =>
        Plugin.api("pico/automation", {
          // @ts-expect-error a computed key is a type error; this pins the runtime check behind it
          hooks: {
            [key]: Hook.define({ description: "A line.", value: Schema.String, onFailure: "skip" }),
          },
        }),
      ).toThrow(/lowercase kebab/);
    }
  });

  it("rejects an action and a hook with the same key, which would share one name", () => {
    const key: string = "added";
    expect(() =>
      Plugin.api("pico/notes", {
        actions: { added: Action.query({ description: "x", output: Empty }) },
        // @ts-expect-error a computed key is a type error; this pins the runtime check behind it
        hooks: {
          [key]: Hook.define({ description: "A line.", value: Schema.String, onFailure: "skip" }),
        },
      }),
    ).toThrow(
      new Error("pico/notes/added: an action and a hook have this name; give them different keys"),
    );
    expect(
      Plugin.api("pico/notes", {
        actions: { add: Action.query({ description: "x", output: Empty }) },
        hooks: {
          added: Hook.define({ description: "A line.", value: Schema.String, onFailure: "skip" }),
        },
      }).hooks.added.name,
    ).toBe("pico/notes/added");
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
          `pico/job/list: its input must have "type": "object" at its JSON Schema root, but the root has ${root}`,
        ),
      );
    }
    expect(
      Plugin.api("pico/job", {
        actions: { list: Action.query({ description: "List jobs.", output: Empty }) },
      }).actions.list.name,
    ).toBe("pico/job/list");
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

describe("Hook.define", () => {
  it("refuses a spec whose onFailure is missing or neither skip nor fail", () => {
    const spec = { description: "A line.", value: Schema.String };
    // @ts-expect-error a missing onFailure is a type error; this pins the runtime check behind it
    expect(() => Hook.define(spec)).toThrow(
      new Error('a hook spec must have onFailure: "skip" or "fail", but this one has no onFailure'),
    );
    // @ts-expect-error an unknown onFailure is a type error; this pins the runtime check behind it
    expect(() => Hook.define({ ...spec, onFailure: "maybe" })).toThrow(
      new Error(
        'a hook spec must have onFailure: "skip" or "fail", but this one has onFailure: "maybe"',
      ),
    );
    expect(Hook.define({ ...spec, onFailure: "skip" }).onFailure).toBe("skip");
    expect(Hook.define({ ...spec, onFailure: "fail" }).onFailure).toBe("fail");
  });
});

describe("Plugin.define", () => {
  it("refuses the kernel's own name, which no plugin can define", () => {
    const setup = () => Effect.void;
    const kernel = Plugin.api("pico/kernel", {});
    const error = new Error("pico/kernel is the kernel's own plugin name; no plugin can define it");
    // @ts-expect-error pico/kernel is a type error; this pins the runtime check behind it
    expect(() => Plugin.define(kernel, { setup })).toThrow(error);
    // @ts-expect-error pico/kernel is a type error; this pins the runtime check behind it
    expect(() => Plugin.define(KernelApi, { setup })).toThrow(error);
    expect(Plugin.define(Plugin.api("pico/kernels", {}), { setup }).api.name).toBe("pico/kernels");
  });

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
