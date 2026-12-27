// The plugin fixtures of packages/host/test/fixtures as a user's plugins.
import { expect } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { seedSettings } from "@usepico/settings/testing";
import { picoRows, row } from "./first-party.ts";
import { clientOf } from "./runtime-process.ts";

const fixtures = `${import.meta.dirname}/../../host/test/fixtures`;
// Copies each fixture into the home's user/plugins/, where one imports another by its relative path.
export const inHome = (home: string, plugins: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${home}/user/plugins`, { recursive: true });
    for (const plugin of plugins)
      yield* fs.copy(`${fixtures}/plugin-${plugin}`, `${home}/user/plugins/plugin-${plugin}`);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// A home with the todo and audit plugins, todo with its limit setting saved as 3, beside one plugin for each
// way a plugin fails to load without waiting for an import timeout.
export const everyCase = (home: string) =>
  Effect.gen(function* () {
    yield* inHome(home, [
      "todo",
      "audit",
      "boom",
      "not-plugin",
      "getter",
      "hijack",
      "impostor",
      "void-setup",
      "refuse",
      "quiet",
    ]);
    yield* seedSettings(`${home}/data/@usepico/settings`, { "acme/todo/limit": 3 });
  });

// The lines the daemon prints for the home everyCase wrote, up to and with its ready line.
export const everyCaseReport = [
  row("@acme/plugin-audit", "acme/audit", "on"),
  row("@acme/plugin-boom", "-", "off  its module failed to load: boom"),
  row("@acme/plugin-getter", "-", "off  reading its default export failed: bad api getter"),
  row(
    "@acme/plugin-hijack",
    "-",
    'off  its default export is not a plugin definition: api.actions.list.name: Expected "acme/hijack/list", got "pico/transcript/list"; api.actions.list.plugin: Expected "acme/hijack", got "pico/transcript"',
  ),
  row(
    "@acme/plugin-impostor",
    "-",
    "off  the plugin name pico/loop is already in use by pico's own plugin @usepico/loop",
  ),
  row(
    "@acme/plugin-not-plugin",
    "-",
    "off  its default export is not a plugin definition: requires: Missing key; setup: Missing key; defaultEnabled: Missing key",
  ),
  row("@acme/plugin-quiet", "acme/quiet", "on"),
  row("@acme/plugin-refuse", "acme/refuse", "on"),
  row("@acme/plugin-todo", "acme/todo", "on"),
  row(
    "@acme/plugin-void-setup",
    "acme/void",
    "off  its setup failed: its result is not a handler for each action: Expected object",
  ),
  ...picoRows(),
  "pico-daemon ready",
  "",
];

const S1 = "01KDVDNA006WS0A7AS7VS1T4TR";

const success = (output: unknown) => ({ _tag: "Success", output });

// A client of the daemon on the home everyCase wrote calls the plugins' actions and stream: a
// hook runs from todo into audit, audit calls one of pico's own, todo reads its setting, that
// plugin keeps its own action names, and refuse's failures keep their messages. A hook handler's
// failure reaches the plugin that ran the hook as the kernel's HookFailed, whose message points at
// pico's log.
export const servesEveryCase = (home: string) =>
  Effect.gen(function* () {
    const client = yield* clientOf(home);
    expect(yield* client.call("acme/todo/add", { title: "x" })).toStrictEqual(
      success({ count: 1 }),
    );
    expect(yield* client.call("acme/todo/add", { title: "y" })).toStrictEqual(
      success({ count: 2 }),
    );
    expect(yield* client.call("acme/audit/log", {})).toStrictEqual(success(["added x", "added y"]));
    expect(yield* client.call("acme/todo/list", {})).toStrictEqual(
      success({ titles: ["x", "y"], limit: 3 }),
    );
    expect(
      yield* Stream.runCollect(yield* client.subscribe("acme/todo/count", { n: "3" })),
    ).toEqual([1, 2, 3]);
    expect(yield* client.call("acme/audit/session", { id: S1, cwd: "/tmp/w" })).toStrictEqual(
      success({ created: { _tag: "Created" }, found: { id: S1, cwd: "/tmp/w" } }),
    );
    expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(
      success([{ id: S1, cwd: "/tmp/w", createdAt: expect.any(Number) }]),
    );
    expect(yield* client.call("acme/refuse/add", {})).toStrictEqual({
      _tag: "Failure",
      code: "failed",
      message: "quota exceeded",
    });
    const failed = (message: string) => ({
      _tag: "ActionFailed",
      reason: expect.objectContaining({ _tag: "Failed", message }),
    });
    expect(yield* Effect.flip(client.subscribe("acme/refuse/gate", {}))).toMatchObject(
      failed("gate closed"),
    );
    const feed = yield* client.subscribe("acme/refuse/feed", {});
    expect(yield* Effect.flip(Stream.runCollect(feed))).toMatchObject(failed("feed broke"));
    expect(yield* client.call("acme/refuse/check", {})).toStrictEqual({
      _tag: "Failure",
      code: "failed",
      message:
        "the hook acme/refuse/checked failed, because the handler of acme/refuse failed; the details are in pico's log",
    });
  });
