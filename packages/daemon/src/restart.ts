import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Host from "@usepico/host";
import { ActionFailed, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import type { Started } from "@usepico/page-build/page";
import { phoneFile, phonePage } from "@usepico/page-build/phone-page";
import { DaemonApi, Restarting } from "./api.ts";

export class Restart extends Schema.TaggedError<Restart, { readonly brand: unique symbol }>()(
  "Restart",
  {},
) {}

const inHome = Effect.provide(BunFileSystem.layer);

export const daemonPlugin = (
  home: string,
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
  switching: Effect.Effect<Host.Switching>,
  guard: Host.StartGuard,
  checkConfig: Effect.Effect<void, Host.BadConfig>,
) =>
  Plugin.define(DaemonApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          KernelApi.hooks["start-check"],
          ({ problems }) =>
            Effect.map(guard.problems, (found) => ({ problems: [...problems, ...found] })),
          { stage: "extend" },
        );
        return {
          restart: {
            run: () =>
              checkConfig.pipe(
                Effect.andThen(Effect.as(restart, Restarting.make({}))),
                Effect.catchTag("BadConfig", ({ file, message }) =>
                  Effect.succeed({
                    _tag: "Refused",
                    message: `${file}: ${message}. pico keeps running.`,
                  } as const),
                ),
              ),
          },
          plugins: { run: () => started },
          switch: {
            run: (changes) =>
              Effect.flatMap(switching, (host) => host.switch(changes)).pipe(
                Effect.as({ _tag: "Switched" } as const),
                Effect.catchTag("SwitchRefused", ({ message }) =>
                  Effect.succeed({ _tag: "Refused", message } as const),
                ),
              ),
          },
          switches: {
            run: () =>
              Effect.flatMap(switching, (host) => host.switches).pipe(
                Effect.map((rows) => ({
                  _tag: "Switches" as const,
                  plugins: rows.map((row) => ({
                    ...row,
                    name: row.name ?? null,
                    description: row.description ?? null,
                    requires: row.requires ?? null,
                  })),
                })),
                Effect.catchTag("BadConfig", ({ message }) =>
                  Effect.succeed({ _tag: "Unreadable", message } as const),
                ),
              ),
          },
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
