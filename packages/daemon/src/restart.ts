import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionFailed, Plugin } from "@usepico/kernel-api";
import type { Started } from "@usepico/page-build/page";
import { phoneFile, phonePage } from "@usepico/page-build/phone-page";
import { DaemonApi, Restarting } from "./api.ts";

export class Restart extends Schema.TaggedError<Restart, { readonly brand: unique symbol }>()(
  "Restart",
  {},
) {}

export const daemonPlugin = (
  home: string,
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
) =>
  Plugin.define(DaemonApi, {
    setup: () =>
      Effect.sync(() => {
        const inHome = Effect.provide(BunFileSystem.layer);
        return {
          restart: { run: () => Effect.as(restart, Restarting.make({})) },
          plugins: { run: () => started },
          page: {
            run: () =>
              Effect.flatMap(started, ({ page }) =>
                inHome(phonePage(home, page)).pipe(
                  Effect.flatMap((found) =>
                    found === undefined
                      ? ActionFailed.failed(
                          `pico has no page ${page}: restart pico to build it again`,
                        )
                      : Effect.succeed(found),
                  ),
                ),
              ),
          },
          "page-file": {
            run: ({ id, path }: { readonly id: string; readonly path: string }) =>
              inHome(phoneFile(home, id, path)).pipe(
                Effect.map((file) =>
                  file._tag === "File"
                    ? ({
                        _tag: "File",
                        base64: Buffer.from(file.bytes).toString("base64"),
                      } as const)
                    : ({
                        _tag: "Refused",
                        reason: file._tag === "NoSuchPage" ? "no such page" : "no such file",
                      } as const),
                ),
              ),
          },
        };
      }),
  });
