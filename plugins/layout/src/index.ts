import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { UiApi } from "@usepico/ui/api";
import type { Row, ViewOp } from "@usepico/ui-api";
import { LayoutApi } from "./api.ts";

type Open = typeof UiApi.actions.opens.output.Type;

const readDevice = (file: URL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const bytes = yield* fs.readFile(Bun.fileURLToPath(file));
    return {
      source: new TextDecoder().decode(bytes),
      sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
    };
  }).pipe(Effect.provide(BunFileSystem.layer));

export const layout = (deviceFile: URL) =>
  Plugin.define(LayoutApi, {
    requires: [ServerApi, UiApi],
    setup: () =>
      Effect.gen(function* () {
        const device = yield* readDevice(deviceFile);
        yield* Hooks.on(
          ServerApi.hooks.roots,
          (roots) => Effect.succeed([...roots, { action: LayoutApi.actions.root.name, input: {} }]),
          { stage: "extend" },
        );
        return {
          root: {
            run: () =>
              Effect.gen(function* () {
                const views = yield* Actions.call(UiApi.actions.list, {});
                const theme = yield* Actions.call(UiApi.actions.theme, {});
                const opens = yield* Actions.subscribe(UiApi.actions.opens, {});
                const rowOf = (open: Open | undefined): Row => ({
                  key: "root",
                  order: "0",
                  node: {
                    t: "Theme",
                    p: theme,
                    c: [
                      {
                        t: "Device",
                        p: {
                          module: {
                            sha256: device.sha256,
                            fetch: {
                              action: LayoutApi.actions.device.name,
                              input: { sha256: device.sha256 },
                            },
                          },
                          export: "Tabs",
                          props: open === undefined ? { views } : { views, open },
                          opens: true,
                        },
                      },
                    ],
                  },
                });
                return Stream.concat(
                  Stream.succeed<ViewOp>({ _tag: "Snapshot", rows: [rowOf(undefined)] }),
                  Stream.map(opens, (open): ViewOp => ({ _tag: "Put", row: rowOf(open) })),
                );
              }),
          },
          device: {
            run: ({ sha256 }) =>
              sha256 === device.sha256
                ? Effect.succeed(device.source)
                : Effect.fail(
                    ActionFailed.failed(
                      `no device code of pico/layout has sha256 ${sha256}; pico/layout/root names the one it has`,
                    ),
                  ),
          },
        };
      }),
  });

export default layout(new URL("./device.js", import.meta.url));
