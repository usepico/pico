// Builds the plugin fixtures of packages/host/test/fixtures into a home with scripts/build-plugin.ts,
// the one writer of the format the host loads, beside this checkout's pico/server, which a client
// reaches the daemon through, and pico/transcript, and writes the home's state/plugins.json.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { clientOf, fileText, finished, writeFile } from "./runtime-process.ts";

const fixtures = `${import.meta.dirname}/../../host/test/fixtures`;
const firstParty = `${import.meta.dirname}/../../../plugins`;
const buildPlugin = `${import.meta.dirname}/../../../scripts/build-plugin.ts`;

const builtInto = (root: string, out: string, fixture: string) =>
  Effect.flatMap(
    finished(
      {
        runtime: [process.execPath, buildPlugin],
        args: [fixture.startsWith("/") ? fixture : `${fixtures}/${fixture}`, "--out", out],
        root,
        env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
      },
      "120 seconds",
    ),
    (build) =>
      build.code === 0
        ? Effect.succeed(build.stdout.trim())
        : Effect.die(`building ${fixture} exited ${build.code}: ${build.stderr}`),
  );

const pluginsJson = (versions: Readonly<Record<string, string>>) =>
  `${JSON.stringify(versions, null, 2)}\n`;

// Each package mapped to the fixture it is built from; answers each package's version directory.
export const installed = (root: string, home: string, plugins: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const versions = Object.fromEntries(
      yield* Effect.forEach(
        Object.entries({
          ...plugins,
          "@pico/plugin-server": `${firstParty}/server`,
          "@pico/plugin-transcript": `${firstParty}/transcript`,
        }),
        ([pkg, fixture]) =>
          Effect.map(
            builtInto(root, `${home}/plugins/${pkg}`, fixture),
            (version) => [pkg, version] as const,
          ),
        { concurrency: "unbounded" },
      ),
    );
    yield* writeFile(`${home}/state/plugins.json`, pluginsJson(versions));
    return versions;
  });

// A copy of a build whose package.json says another package or other versions, as a build by
// another kernel-api or effect would.
const copied = (from: string, to: string, edit: (text: string) => string) =>
  Effect.gen(function* () {
    yield* writeFile(`${to}/dist/index.js`, yield* fileText(`${from}/dist/index.js`));
    yield* writeFile(`${to}/package.json`, edit(yield* fileText(`${from}/package.json`)));
  });

// A home with the todo and audit plugins, todo set up with limit = "3", beside one plugin for each
// way a plugin on disk fails to load without waiting for an import timeout.
export const everyCase = (root: string, home: string) =>
  Effect.gen(function* () {
    const versions = yield* installed(root, home, {
      "@acme/plugin-todo": "plugin-todo",
      "@acme/plugin-audit": "plugin-audit",
      "@acme/plugin-boom": "plugin-boom",
      "@acme/plugin-not-plugin": "plugin-not-plugin",
      "@acme/plugin-getter": "plugin-getter",
      "@acme/plugin-hijack": "plugin-hijack",
      "@acme/plugin-impostor": "plugin-impostor",
      "@pico/daemon": "plugin-todo",
      "@acme/plugin-void-setup": "plugin-void-setup",
      "@acme/plugin-refuse": "plugin-refuse",
      "@acme/plugin-quiet": "plugin-quiet",
    });
    // The impostor fixture names itself pico/loop; on disk it takes the name of the builtin pico/daemon.
    const impostor = `${home}/plugins/@acme/plugin-impostor/${versions["@acme/plugin-impostor"]}/dist/index.js`;
    yield* writeFile(
      impostor,
      (yield* fileText(impostor)).replaceAll('"pico/loop"', '"pico/daemon"'),
    );
    const boom = `${home}/plugins/@acme/plugin-boom/${versions["@acme/plugin-boom"]}`;
    yield* copied(boom, `${home}/plugins/@acme/plugin-next-api/v1`, (text) =>
      text.replace("plugin-boom", "plugin-next-api").replace('"0.1.0"', '"1.0.0"'),
    );
    yield* copied(boom, `${home}/plugins/@acme/plugin-next-effect/v1`, (text) =>
      text.replace("plugin-boom", "plugin-next-effect").replace(/"4\.\d+\.\d+"/u, '"5.0.0"'),
    );
    yield* copied(boom, `${home}/plugins/@acme/plugin-renamed/v1`, (text) => text);
    const all: Readonly<Record<string, string>> = {
      ...versions,
      "@acme/plugin-next-api": "v1",
      "@acme/plugin-next-effect": "v1",
      "@acme/plugin-renamed": "v1",
      "@acme/plugin-missing": "0123456789ab",
    };
    yield* writeFile(`${home}/state/plugins.json`, pluginsJson(all));
    yield* writeFile(`${home}/user/pico.toml`, '[plugins."@acme/plugin-todo"]\nlimit = "3"\n');
    return all;
  });

export const row = (pkg: string, name: string, status: string) =>
  expect.stringMatching(
    new RegExp(`^${RegExp.escape(pkg)} +${RegExp.escape(name)} +${RegExp.escape(status)}$`, "u"),
  );

export const picoRows = [
  row("@pico/daemon", "pico/daemon", "on"),
  row("@pico/plugin-server", "pico/server", "on"),
  row("@pico/plugin-transcript", "pico/transcript", "on"),
];

// The lines the daemon prints for the home everyCase wrote, up to and with its ready line.
export const everyCaseReport = (home: string) => [
  row("@acme/plugin-audit", "acme/audit", "on"),
  row("@acme/plugin-boom", "-", "off  its module failed to load: boom"),
  row("@acme/plugin-getter", "-", "off  reading its default export failed: bad api getter"),
  row(
    "@acme/plugin-hijack",
    "-",
    'off  its default export is not a plugin definition: api.actions.list.name: Expected "acme/hijack/list", got "pico/transcript/list"; api.actions.list.plugin: Expected "acme/hijack", got "pico/transcript"',
  ),
  row("@acme/plugin-impostor", "-", "off  a builtin plugin is also named pico/daemon"),
  row(
    "@acme/plugin-missing",
    "-",
    `off  not installed: ${home}/plugins/@acme/plugin-missing/0123456789ab does not exist`,
  ),
  row(
    "@acme/plugin-next-api",
    "-",
    "off  it requires @pico/kernel-api ^1.0.0, but this pico has 0.1.0",
  ),
  row(
    "@acme/plugin-next-effect",
    "-",
    "off  it was built with effect 5.0.0, but this pico has effect 4.2.0; the major versions must match",
  ),
  row(
    "@acme/plugin-not-plugin",
    "-",
    "off  its default export is not a plugin definition: requires: Missing key; setup: Missing key; defaultEnabled: Missing key; settings: Missing key",
  ),
  row("@acme/plugin-quiet", "acme/quiet", "on"),
  row("@acme/plugin-refuse", "acme/refuse", "on"),
  row(
    "@acme/plugin-renamed",
    "-",
    `off  ${home}/plugins/@acme/plugin-renamed/v1/package.json names the package @acme/plugin-boom, not @acme/plugin-renamed`,
  ),
  row("@acme/plugin-todo", "acme/todo", "on"),
  row(
    "@acme/plugin-void-setup",
    "acme/void",
    "off  its setup failed: its result is not a handler for each action: Expected object",
  ),
  ...picoRows.slice(0, 1),
  row("@pico/daemon", "-", "off  a builtin plugin also has the package @pico/daemon"),
  ...picoRows.slice(1),
  "pico-daemon ready",
  "",
];

const S1 = "01KDVDNA006WS0A7AS7VS1T4TR";

const success = (output: unknown) => ({ _tag: "Success", output });

// A client of the daemon on the home everyCase wrote calls the disk plugins' actions and stream: a
// hook runs from todo into audit, audit calls a builtin, todo gets its setting decoded, the
// builtin keeps its own action names, and refuse's failures keep their messages. A hook handler's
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
      success([{ id: S1, cwd: "/tmp/w" }]),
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
