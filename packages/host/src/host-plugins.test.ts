import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, InputId, PluginId, SessionId, Sessions } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { bootFailure, booted, definitions, fieldsOf, homeWith, statusOf } from "../test/boot.ts";
import { dirAt, writeAt } from "../test/files.ts";
import { hookLogAt } from "../test/hook-log.ts";
import { hosted, probe } from "../test/hosted.ts";
import { Probe } from "../test/roots/probes/probe/src/api.ts";

const on = { _tag: "On" };
const session = SessionId.make("01J00000000000000000000001");

describe("the plugins the host defines", () => {
  it.effect(
    "stay on and take no settings, whatever their tables say, with a warning for a table that holds more than enabled = true",
    () =>
      Effect.gen(function* () {
        const report = yield* booted(
          yield* homeWith({
            toml: '[plugins."pico/config"]\nenabled = false\n\n[plugins."pico/plugins"]\nenabled = true\n',
          }),
        );
        expect(report.hosted).toStrictEqual([
          { _tag: "Host", id: "pico/config", status: on },
          { _tag: "Host", id: "pico/plugins", status: on },
        ]);
        expect(report.warnings).toStrictEqual([{ _tag: "IgnoredTable", id: "pico/config" }]);
        const odd = yield* booted(
          yield* homeWith({
            toml: '[plugins]\n"pico/config" = false\n\n[plugins."pico/plugins"]\nverbose = true\n',
          }),
        );
        expect(odd.warnings).toStrictEqual([
          { _tag: "IgnoredTable", id: "pico/config" },
          { _tag: "IgnoredTable", id: "pico/plugins" },
        ]);
        expect(statusOf(odd, "pico/config")).toStrictEqual(on);
        expect(statusOf(odd, "pico/plugins")).toStrictEqual(on);
        const home = yield* homeWith({
          toml: '[plugins."pico/config"]\nenabled = false\n',
          user: { probe },
        });
        const host = yield* hosted(home);
        const config = yield* host.call(
          Actions.call(Host.Config.actions.get, { plugin: PluginId.make("pico/config") }),
        );
        expect(config).toStrictEqual({
          table: { enabled: false },
          revision: config.revision,
          settings: {},
          restartPending: false,
        });
        expect(host.report.plugins.map(({ _tag }) => _tag)).toStrictEqual([
          "Host",
          "Host",
          ...Array.from({ length: 5 }, () => "Builtin"),
          "Directory",
        ]);
      }),
  );

  it.effect(
    "offer none of their actions to the model, which reaches them only through another plugin",
    () =>
      Effect.gen(function* () {
        const actions = [
          ...Object.values(Host.Config.actions),
          ...Object.values(Host.Plugins.actions),
        ];
        expect(actions.map(({ name, expose }) => [name, expose])).toStrictEqual([
          ["config_get", "never"],
          ["config_set", "never"],
          ["plugins_list", "never"],
          ["plugins_watch", "never"],
          ["plugins_hooks", "never"],
          ["plugins_enable", "never"],
          ["plugins_disable", "never"],
        ]);
        const host = yield* hosted(yield* homeWith({ user: { probe } }));
        yield* host.call(
          Effect.gen(function* () {
            yield* Sessions.create({ id: session, cwd: "/work/s1" });
            yield* Sessions.send(session, {
              id: InputId.make("01J00000000000000000000002"),
              text: "Turn the browser on.",
            });
          }),
        );
        expect(yield* host.offered).toStrictEqual(["fine_show", "probe_ping"]);
      }),
  );

  it.effect("list each core hook's handlers in the order they run", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ user: { probe } });
      const host = yield* hosted(home, { builtins: [definitions.after, definitions.before] });
      expect(yield* host.call(Actions.call(Host.Plugins.actions.hooks, {}))).toStrictEqual([
        { hook: "context.init", handlers: [{ plugin: "test/before" }, { plugin: "test/probe" }] },
        { hook: "context.entry", handlers: [{ plugin: "test/before" }, { plugin: "test/probe" }] },
        {
          hook: "action.call",
          handlers: [
            { plugin: "test/before", rule: { _tag: "Exists", target: "/action" } },
            { plugin: "test/after", rule: { _tag: "Eq", target: "/action", is: "probe_ping" } },
          ],
        },
      ]);
      const log = hookLogAt(home);
      const before = log.length;
      expect(yield* host.call(Actions.call(Probe.actions.ping, {}))).toBe("pong");
      expect(log.slice(before)).toStrictEqual(["test/before", "test/after"]);
    }),
  );

  it.effect(
    "fail the boot with HostPluginOff, naming the plugin and core's reason, when core does not start one",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* dirAt(`${home}/data`);
        yield* writeAt(`${home}/data/config`, "a file where pico/config keeps its data\n");
        const error = yield* bootFailure(home);
        expect(error).toBeInstanceOf(Host.HostPluginOff);
        expect(fieldsOf(error)).toStrictEqual({
          _tag: "HostPluginOff",
          id: "pico/config",
          reason: { _tag: "SetupFailed", message: expect.stringContaining(`${home}/data/config`) },
        });
        expect(error.message).toMatch(
          /^pico\/config is part of the host and must be on, but its setup failed: /u,
        );
      }),
  );
});
