import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { type Node, ViewOp } from "@usepico/ui-api";

const FixApi = Plugin.api("acme/fix", {
  actions: {
    root: Action.query({
      description:
        "Streams a UI root of two rows: acme/fix's Inputs, which handles opens, and its Plain, which does not.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answers the source of acme/fix's device code when sha256 is its SHA-256, and fails otherwise.",
      input: Schema.Struct({ sha256: Schema.String }),
      output: Schema.String,
    }),
    list: Action.query({
      description: "Streams one row: a button that opens acme/fix/view with n 1.",
      stream: true,
      input: Schema.Struct({ where: Schema.String }),
      output: ViewOp,
    }),
    view: Action.query({
      description: "Streams one row naming n, and logs each time it runs.",
      stream: true,
      input: Schema.Struct({ n: Schema.Int }),
      output: ViewOp,
    }),
    part: Action.query({
      description: "Streams one row naming the part, and logs each subscription.",
      stream: true,
      input: Schema.Struct({ name: Schema.String }),
      output: ViewOp,
    }),
  },
});

const readDevice = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const bytes = yield* fs.readFile(Bun.fileURLToPath(new URL("./device.js", import.meta.url)));
  return {
    source: new TextDecoder().decode(bytes),
    sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
  };
}).pipe(Effect.provide(BunFileSystem.layer));

// Logs the line and, when ACME_FIX_EVENTS names a file, appends it there, where a test reads it at
// once: the daemon's log reaches a file only in bursts.
const note = (line: string) =>
  Effect.gen(function* () {
    yield* Effect.logInfo(line);
    const file = yield* Config.option(Config.String("ACME_FIX_EVENTS"));
    if (Option.isNone(file)) return;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(file.value, `${line}\n`, { flag: "a" });
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const one = (node: Node) =>
  Stream.concat(
    Stream.succeed({ _tag: "Snapshot", rows: [{ key: "row", order: "0", node }] } as const),
    Stream.never,
  );

// A UI root that drives the input contract: Inputs logs each event it hears, and the daemon logs
// each run of list, view and part, so a run shows which inputs reached the daemon.
export default Plugin.define(FixApi, {
  requires: [ServerApi],
  setup: () =>
    Effect.gen(function* () {
      const device = yield* readDevice;
      yield* Hooks.on(
        ServerApi.hooks.roots,
        (roots) => Effect.succeed([...roots, { action: FixApi.actions.root.name, input: {} }]),
        { stage: "extend" },
      );
      const module = {
        sha256: device.sha256,
        fetch: { action: FixApi.actions.device.name, input: { sha256: device.sha256 } },
      };
      const inputs = {
        t: "Device",
        p: { module, export: "Inputs", props: {}, opens: true },
      } as const;
      const plain = { t: "Device", p: { module, export: "Plain", props: {} } } as const;
      return {
        root: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [
                    { key: "inputs", order: "0", node: inputs },
                    { key: "plain", order: "1", node: plain },
                  ],
                } as const),
                Stream.never,
              ),
            ),
        },
        device: {
          run: ({ sha256 }) =>
            sha256 === device.sha256
              ? Effect.succeed(device.source)
              : Effect.fail(ActionFailed.failed(`no device code of acme/fix has sha256 ${sha256}`)),
        },
        list: {
          run: ({ where }) =>
            Effect.as(
              note(`acme/fix/list ${where} subscribed`),
              one({
                t: "Pressable",
                p: {
                  onPress: { open: { action: FixApi.actions.view.name, input: { n: 1 } } },
                  label: `open from ${where}`,
                  style: { padding: 6, borderWidth: 1, borderColor: "$border" },
                },
                c: [`open n1 (${where})`],
              }),
            ),
        },
        view: {
          run: ({ n }) => Effect.as(note(`acme/fix/view n=${n} ran`), one(`acme/fix/view n=${n}`)),
        },
        part: {
          run: ({ name }) =>
            Effect.as(note(`acme/fix/part ${name} subscribed`), one(`part ${name}`)),
        },
      };
    }),
});
