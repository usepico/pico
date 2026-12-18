import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { ViewOp } from "@usepico/ui-api";

const DragApi = Plugin.api("acme/drag", {
  actions: {
    root: Action.query({
      description:
        "Streams a UI root of one row: acme/drag's Drag, which logs each event it hears.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answers the source of acme/drag's device code when sha256 is its SHA-256, and fails otherwise.",
      input: Schema.Struct({ sha256: Schema.String }),
      output: Schema.String,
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

// A UI root with acme/drag's Drag, a Device whose tree has every drag source, drop target and
// splitter the drag contract has, and a log of each event it hears.
export default Plugin.define(DragApi, {
  requires: [ServerApi],
  setup: () =>
    Effect.gen(function* () {
      const device = yield* readDevice;
      yield* Hooks.on(
        ServerApi.hooks.roots,
        (roots) => Effect.succeed([...roots, { action: DragApi.actions.root.name, input: {} }]),
        { stage: "extend" },
      );
      const drag = {
        t: "Device",
        p: {
          module: {
            sha256: device.sha256,
            fetch: { action: DragApi.actions.device.name, input: { sha256: device.sha256 } },
          },
          export: "Drag",
          props: {},
        },
      } as const;
      return {
        root: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [{ key: "drag", order: "0", node: drag }],
                } as const),
                Stream.never,
              ),
            ),
        },
        device: {
          run: ({ sha256 }) =>
            sha256 === device.sha256
              ? Effect.succeed(device.source)
              : Effect.fail(
                  ActionFailed.failed(`no device code of acme/drag has sha256 ${sha256}`),
                ),
        },
      };
    }),
});
