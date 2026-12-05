import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import { Plugin } from "@pico/plugin-api";
import type { Boot } from "./boot-report.ts";
import type { Hosted } from "./config-plugin.ts";
import { checkable, writable } from "./known-plugin.ts";
import { accepted, settingsIn, tableOf } from "./plugin-table.ts";
import { Plugins } from "./api/plugins.ts";
import { canonical } from "./toml-value.ts";

const switched = (current: unknown, enabled: boolean) =>
  ({ _tag: "Write", table: { ...tableOf(current), enabled } }) as const;

export const pluginsPlugin = ({ file, boot, plugins }: Hosted, booted: Deferred.Deferred<Boot>) => {
  const listed = Effect.gen(function* () {
    const { report } = yield* Deferred.await(booted);
    const now = yield* Effect.result(file.read);
    return {
      ...report,
      restartPending:
        Result.isFailure(now) || canonical(now.success.toml.document) !== canonical(boot.document),
    };
  });
  return Plugin.define(Plugins, {
    setup: () =>
      Effect.succeed({
        list: { run: () => listed },
        watch: {
          run: () =>
            file.written.pipe(
              Stream.mapEffect(() => listed),
              Stream.changes,
            ),
        },
        hooks: {
          run: () =>
            Effect.map(Deferred.await(booted), ({ hooks }) => {
              const context = hooks.context.map((plugin) => ({ plugin }));
              return [
                { hook: "context.init", handlers: context },
                { hook: "context.entry", handlers: context },
                { hook: "action.call", handlers: hooks.actionCall },
              ] as const;
            }),
        },
        enable: {
          run: ({ plugin: id }) =>
            Effect.flatMap(checkable(plugins, id), (definition) =>
              file.writeTable(id, (current) =>
                Effect.as(
                  accepted(id, definition, settingsIn(tableOf(current))),
                  switched(current, true),
                ),
              ),
            ),
        },
        disable: {
          run: ({ plugin: id }) =>
            Effect.flatMap(writable(plugins, id), () =>
              file.writeTable(id, (current) => Effect.succeed(switched(current, false))),
            ),
        },
      }),
  });
};
