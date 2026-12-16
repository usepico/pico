import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Kernel from "@usepico/kernel";
import { KernelApi, PluginName } from "@usepico/kernel-api";

const name = (plugin: string) => PluginName.make(plugin);

describe("offMessage", () => {
  it("says why a plugin is off, naming the plugins and the hook involved", () => {
    expect(
      (
        [
          { _tag: "DuplicateName", name: name("acme/todo") },
          { _tag: "DuplicateName", name: KernelApi.name },
          { _tag: "RequiresCycle", plugins: [] },
          { _tag: "RequiresCycle", plugins: [name("acme/b"), name("acme/c")] },
          { _tag: "Requires", plugins: [name("acme/todo")] },
          { _tag: "Requires", plugins: [name("acme/todo"), name("acme/job")] },
          { _tag: "SetupFailed", message: "the config server is unreachable" },
          { _tag: "SetupTimedOut", after: Duration.seconds(1) },
          { _tag: "HookOrder", hook: "acme/todo/before-add", conflict: "cycle", plugins: [] },
          {
            _tag: "HookOrder",
            hook: "pico/kernel/started",
            conflict: "wildcard",
            plugins: [name("acme/b"), name("acme/c")],
          },
        ] satisfies ReadonlyArray<Kernel.OffReason>
      ).map(Kernel.offMessage),
    ).toStrictEqual([
      "another plugin is also named acme/todo",
      "pico/kernel is the kernel's own plugin name",
      "it requires itself",
      "it requires acme/b, which requires acme/c, which requires it",
      "it requires acme/todo, which is not on",
      "it requires acme/todo and acme/job, which are not on",
      "its setup failed: the config server is unreachable",
      "its setup ran longer than 1s",
      "its acme/todo/before-add handlers order each other in a cycle",
      'its pico/kernel/started handlers and those of acme/b and acme/c ask for an order that before: "*" or after: "*" contradicts',
    ]);
  });
});
