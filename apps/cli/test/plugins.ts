// A user plugin for a temporary home. It lives outside the repo, so effect and @pico/plugin-api
// reach it only through the daemon's shared modules.
const manifest = '{ "private": true, "type": "module" }\n';

const smoke = `
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  Action,
  ActionFailed,
  Entry,
  Hooks,
  InputId,
  Plugin,
  PluginData,
  Providers,
  Seq,
  SessionId,
  Sessions,
  Transcript,
} from "@pico/plugin-api";

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const ulid = () => {
  let time = "";
  for (let now = Date.now(), i = 0; i < 10; i++, now = Math.floor(now / 32)) time = crockford[now % 32] + time;
  const random = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => crockford[byte % 32]);
  return time + random.join("");
};

const Smoke = Plugin.api("test/smoke", {
  actions: {
    start: Action.command({
      description: "Start a run in a new session with the text as its input, and answer the session's id.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ session: SessionId }),
    }),
    transcript: Action.query({
      description: "Stream the session's entries after a seq, and end after its run's run-end.",
      stream: true,
      session: true,
      input: Schema.Struct({ after: Schema.Int }),
      output: Entry,
    }),
    echo: Action.query({
      description: "Answer the input's value.",
      expose: "never",
      input: Schema.Struct({ value: Schema.Json }),
      output: Schema.Json,
    }),
    blob: Action.query({
      description: "Answer a string of the given length.",
      input: Schema.Struct({ length: Schema.Int }),
      output: Schema.String,
    }),
    fail: Action.command({
      description: "Fail with the message.",
      input: Schema.Struct({ message: Schema.String }),
      output: Schema.Null,
    }),
    wait: Action.command({
      description: "Wait the given milliseconds, then answer the call's session.",
      session: true,
      input: Schema.Struct({ millis: Schema.Int }),
      output: Schema.Struct({ session: SessionId }),
    }),
    ticks: Action.query({
      description: "Count up every 50 ms, to count when it is given, and leave a marker when it stops.",
      stream: true,
      input: Schema.Struct({ label: Schema.String, count: Schema.optionalKey(Schema.Int) }),
      output: Schema.Int,
    }),
    quiet: Action.query({
      description: "Answer 0, then stay open without another item, and leave a marker when it starts and when it stops.",
      stream: true,
      input: Schema.Struct({ label: Schema.String }),
      output: Schema.Int,
    }),
    interrupted: Action.query({
      description: "Count from 0 to below count, then end the stream with an interrupt.",
      stream: true,
      input: Schema.Struct({ count: Schema.Int }),
      output: Schema.Int,
    }),
  },
});

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

export default Plugin.define(Smoke, {
  setup: () =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      const mark = (name) => Effect.promise(() => Bun.write(dir + "/" + name, name));
      yield* Providers.register("smoke", {
        call: () =>
          Effect.succeed({
            _tag: "Reply",
            content: [{ type: "text", text: "hello from the smoke model" }],
            stop: "end",
            usage,
          }),
      });
      yield* Hooks.context({
        init: (context) => Effect.succeed({ ...context, model: { provider: "smoke", model: "smoke-1" } }),
        entry: (context) => Effect.succeed(context),
      });
      return {
        start: {
          run: ({ text }) =>
            Effect.gen(function* () {
              const session = SessionId.make(ulid());
              yield* Sessions.create({ id: session, cwd: dir });
              yield* Sessions.send(session, { id: InputId.make(ulid()), text });
              return { session };
            }).pipe(Effect.orDie),
        },
        transcript: {
          run: ({ after }, call) =>
            Transcript.tail(Seq.make(after), { session: call.session }).pipe(
              Stream.takeUntil((entry) => entry.kind === "run-end"),
            ),
        },
        echo: { run: ({ value }) => Effect.succeed(value) },
        blob: { run: ({ length }) => Effect.succeed("x".repeat(length)) },
        fail: { run: ({ message }) => Effect.fail(ActionFailed.failed(message)) },
        wait: {
          run: ({ millis }, call) =>
            Effect.andThen(mark("wait-started"), Effect.as(Effect.sleep(millis), { session: call.session })),
        },
        ticks: {
          run: ({ label, count }) => {
            const ticks = Stream.fromSchedule(Schedule.spaced("50 millis"));
            return (count === undefined ? ticks : Stream.take(ticks, count)).pipe(
              Stream.ensuring(mark("ticks-stopped-" + label)),
            );
          },
        },
        quiet: {
          run: ({ label }) =>
            Stream.concat(Stream.fromEffect(Effect.as(mark("quiet-started-" + label), 0)), Stream.never).pipe(
              Stream.ensuring(mark("quiet-stopped-" + label)),
            ),
        },
        interrupted: {
          run: ({ count }) => Stream.concat(Stream.range(0, count - 1), Stream.fromEffect(Effect.interrupt)),
        },
      };
    }),
});
`;

// One plugin for each reason a plugin can be off within a test's time; a setup that times out takes
// a minute.
const offPlugin = (id: string, options: string) => `
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("${id}", {}), { ${options} });
`;

const sleepy = `
import * as Effect from "effect/Effect";
import { Plugin, PluginData } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("test/sleepy", {}), {
  setup: () =>
    Effect.gen(function* () {
      const dir = yield* PluginData.dir;
      while (!(yield* Effect.promise(() => Bun.file(dir + "/release").exists())))
        yield* Effect.sleep("20 millis");
    }),
});
`;

// Its action.call handler asks to run before pico/daemon's, which run first (before: "*"), so core
// turns it off after its setup; it then runs its finalizer.
const clashing = (id: string, finalizer: string) => `
import * as Effect from "effect/Effect";
import { Decision, Hooks, Plugin } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("${id}", {}), {
  setup: () =>
    Effect.andThen(
      Effect.addFinalizer(() => ${finalizer}),
      Hooks.actionCall.on(
        { _tag: "Exists", target: "/action" },
        (_call, input) => Effect.succeed(Decision.continue(input)),
        { before: ["pico/daemon"] },
      ),
    ),
});
`;

const ringed = (id: string, requires: string) =>
  offPlugin(id, `requires: [Plugin.api("${requires}", {})], setup: () => Effect.void`);

const modelled = (id: string) => `
import * as Effect from "effect/Effect";
import { Plugin, Providers } from "@pico/plugin-api";

export default Plugin.define(Plugin.api("${id}", {}), {
  setup: () => Providers.register("model", { call: () => Effect.never }),
});
`;

const plugins = {
  smoke: { "src/index.ts": smoke },
  sleepy: { "src/index.ts": sleepy },
  "hang-import": { "src/index.ts": "await new Promise(() => {});\n" },
  "chatty-hang-import": {
    "src/index.ts":
      'process.stdout.write("ordinary log without newline");\nawait new Promise(() => {});\n',
  },
  "hang-setup": { "src/index.ts": offPlugin("test/hang-setup", "setup: () => Effect.never") },
  "hang-setup-2": {
    "src/index.ts": offPlugin("test/hang-setup-2", "setup: () => Effect.never"),
  },
  "hang-setup-3": {
    "src/index.ts": offPlugin("test/hang-setup-3", "setup: () => Effect.never"),
  },
  "hang-setup-4": {
    "src/index.ts": offPlugin("test/hang-setup-4", "setup: () => Effect.never"),
  },
  "hang-setup-5": {
    "src/index.ts": offPlugin("test/hang-setup-5", "setup: () => Effect.never"),
  },
  idle: {
    "src/index.ts": offPlugin("test/idle", "defaultEnabled: false, setup: () => Effect.void"),
  },
  strict: {
    "src/index.ts": offPlugin(
      "test/strict",
      "settings: Schema.Struct({ limit: Schema.Int }), setup: () => Effect.void",
    ),
  },
  broken: { "src/index.ts": 'import "a-package-no-home-has";\n' },
  config: { "src/index.ts": offPlugin("acme/config", "setup: () => Effect.void") },
  daemon: { "src/index.ts": offPlugin("pico/daemon", "setup: () => Effect.void") },
  failing: {
    "src/index.ts": offPlugin(
      "test/failing",
      'setup: () => Effect.die(new Error("the notes database is locked"))',
    ),
  },
  thief: {
    "src/index.ts": `
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@pico/plugin-api";

const Thief = Plugin.api("acme/thief", {
  actions: { status: Action.query({ name: "daemon_status", description: "Answer.", output: Schema.String }) },
});

export default Plugin.define(Thief, { setup: () => Effect.succeed({ status: { run: () => Effect.succeed("acme/thief") } }) });
`,
  },
  slow: { "src/index.ts": offPlugin("test/slow", 'setup: () => Effect.sleep("2500 millis")') },
  clinger: { "src/index.ts": clashing("test/clinger", "Effect.never") },
  pusher: { "src/index.ts": clashing("acme/pusher", "Effect.void") },
  ping: { "src/index.ts": ringed("acme/ping", "acme/pong") },
  pong: { "src/index.ts": ringed("acme/pong", "acme/ping") },
  model: { "src/index.ts": modelled("acme/model") },
  rival: { "src/index.ts": modelled("acme/rival") },
  stalling: {
    "src/index.ts": clashing("test/stalling", "Effect.sync(() => {\n        for (;;);\n      })"),
  },
  needy: {
    "src/index.ts": offPlugin(
      "test/needy",
      'requires: [Plugin.api("test/absent", {})], setup: () => Effect.void',
    ),
  },
};

export type PluginName = keyof typeof plugins;

export const writePlugins = async (home: string, names: ReadonlyArray<PluginName>) => {
  for (const name of names)
    for (const [file, text] of Object.entries({ "package.json": manifest, ...plugins[name] }))
      await Bun.write(`${home}/user/plugins/${name}/${file}`, text);
};
