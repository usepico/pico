import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { ViewOp } from "@usepico/ui-api";

const KeepApi = Plugin.api("acme/keep", {
  actions: {
    root: Action.query({
      description:
        "Streams a UI root of two rows: acme/keep's Counter, and a subscription to acme/other/view.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answers the source of acme/keep's device code when sha256 is its SHA-256, and fails otherwise.",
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

// A UI root with acme/keep's Counter beside the view acme/other streams, each a Device that keeps
// its count on the device.
export default Plugin.define(KeepApi, {
  requires: [ServerApi],
  setup: () =>
    Effect.gen(function* () {
      const device = yield* readDevice;
      yield* Hooks.on(
        ServerApi.hooks.roots,
        (roots) => Effect.succeed([...roots, { action: KeepApi.actions.root.name, input: {} }]),
        { stage: "extend" },
      );
      const counter = {
        t: "Device",
        p: {
          module: {
            sha256: device.sha256,
            fetch: { action: KeepApi.actions.device.name, input: { sha256: device.sha256 } },
          },
          export: "Counter",
          props: {},
        },
      } as const;
      const other = { t: "Subscribe", p: { action: "acme/other/view", input: {} } } as const;
      return {
        root: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [
                    { key: "keep", order: "0", node: counter },
                    { key: "other", order: "1", node: other },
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
              : Effect.fail(
                  ActionFailed.failed(`no device code of acme/keep has sha256 ${sha256}`),
                ),
        },
      };
    }),
});
