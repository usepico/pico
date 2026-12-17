import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { UiApi } from "@usepico/ui/api";
import type { Node } from "@usepico/ui-api";
import { LayoutApi } from "./api.ts";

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
                const node: Node = {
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
                        props: { views },
                      },
                    },
                  ],
                };
                return Stream.concat(
                  Stream.succeed({ _tag: "Snapshot", rows: [{ key: "root", order: "0", node }] }),
                  Stream.never,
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
