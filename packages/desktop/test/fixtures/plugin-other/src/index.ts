import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Plugin } from "@usepico/kernel-api";
import { ViewOp } from "@usepico/ui-api";

const OtherApi = Plugin.api("acme/other", {
  actions: {
    view: Action.query({
      description: "Streams a view of one row: acme/other's Counter.",
      stream: true,
      output: ViewOp,
    }),
    device: Action.query({
      description:
        "Answers the source of acme/other's device code when sha256 is its SHA-256, and fails otherwise.",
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

// A view of a Counter of its own, which keeps its count apart from acme/keep's.
export default Plugin.define(OtherApi, {
  setup: () =>
    Effect.gen(function* () {
      const device = yield* readDevice;
      const counter = {
        t: "Device",
        p: {
          module: {
            sha256: device.sha256,
            fetch: { action: OtherApi.actions.device.name, input: { sha256: device.sha256 } },
          },
          export: "Counter",
          props: {},
        },
      } as const;
      return {
        view: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.succeed({
                  _tag: "Snapshot",
                  rows: [{ key: "counter", order: "0", node: counter }],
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
                  ActionFailed.failed(`no device code of acme/other has sha256 ${sha256}`),
                ),
        },
      };
    }),
});
