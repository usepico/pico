import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import { UiApi } from "@usepico/ui/api";
import type { Row, ViewOp } from "@usepico/ui-api";
import { LayoutApi } from "./api.ts";

type Open = typeof UiApi.actions.opens.output.Type;

const kept = 64;

const ownTokens = [
  { name: "pico/layout.drop", light: "$primary", dark: "$primary" },
  { name: "pico/layout.splitter", light: "$primary", dark: "$primary" },
  { name: "pico/layout.divider", light: "$border", dark: "$border" },
  { name: "pico/layout.focus", light: "$ring", dark: "$ring" },
] as const;

const pause = "1 second";

const subscribeOpens = Actions.subscribe(UiApi.actions.opens, {});

// pico/ui ends a subscription that falls 16 opens behind, and an open sent before the next one
// reaches no one, so an ended stream is taken again at once and only a refused subscription waits.
const reopened = Stream.retry(
  Stream.unwrap(Effect.retry(subscribeOpens, Schedule.spaced(pause))),
  Schedule.forever,
);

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
        yield* Hooks.on(UiApi.hooks.tokens, (tokens) => Effect.succeed([...tokens, ...ownTokens]), {
          stage: "extend",
        });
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
                const opens = yield* Effect.match(subscribeOpens, {
                  onFailure: () => Stream.unwrap(Effect.as(Effect.sleep(pause), reopened)),
                  onSuccess: (stream) => Stream.catch(stream, () => reopened),
                });
                const rowOf = (requests: ReadonlyArray<Open>): Row => ({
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
                          props: requests.length === 0 ? { views } : { views, opens: requests },
                          opens: true,
                        },
                      },
                    ],
                  },
                });
                return Stream.scan(
                  opens,
                  (): ReadonlyArray<Open> => [],
                  (recent, open) => [...recent, open].slice(-kept),
                ).pipe(
                  Stream.buffer({ capacity: 1, strategy: "sliding" }),
                  Stream.mapAccum(
                    () => true,
                    (first, recent) =>
                      [
                        false,
                        [
                          first
                            ? ({ _tag: "Snapshot", rows: [rowOf(recent)] } satisfies ViewOp)
                            : ({ _tag: "Put", row: rowOf(recent) } satisfies ViewOp),
                        ],
                      ] as const,
                  ),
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
