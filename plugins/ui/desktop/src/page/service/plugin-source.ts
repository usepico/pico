import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import { DaemonApi } from "@usepico/daemon/api";
import { type PageContent, Started } from "@usepico/page-build/page";
import { Daemon } from "@usepico/ui/client";
import {
  type ImportEntry,
  type Listed,
  listedFrom,
  PluginSource,
} from "@usepico/ui-page/front-end";
import { currentRoute } from "../../launch.ts";
import { pageKept } from "./closing.ts";

// The plugins in the window's own page that pico has on, and those it has off for a problem. A window whose
// pico has another page than content opens that one in its own place, before it runs any plugin.
export const pagePlugins = ({
  content,
  origin,
  importEntry,
  reload,
}: {
  readonly content: PageContent;
  readonly origin: string;
  readonly importEntry: ImportEntry;
  readonly reload: () => void;
}) =>
  Layer.effect(
    PluginSource,
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const client = yield* HttpClient.HttpClient;
      const kept = yield* pageKept;
      const list = listedFrom(content, importEntry);
      let listed: ReadonlyArray<Listed> = [];
      const remember = (started: Started) => {
        listed = list(started);
        return listed;
      };

      // What the last start that became ready left, while the page it names is whole.
      const onDisk = client.get(`${origin}${currentRoute}`).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap(HttpClientResponse.schemaBodyJson(Started)),
        Effect.scoped,
        Effect.orElseSucceed(() => undefined),
      );

      const reopened = kept.pipe(Effect.andThen(Effect.sync(reload)), Effect.andThen(Effect.never));

      return PluginSource.of({
        now: Effect.gen(function* () {
          const started = yield* daemon.call(DaemonApi.actions.plugins, {});
          if (started.page === content.id) return remember(started);
          if ((yield* onDisk)?.page === started.page) return yield* reopened;
          return [
            ...listed,
            {
              _tag: "Broken",
              plugin: DaemonApi.name,
              problem: `This window shows the page ${content.id}, but pico runs with the page ${started.page}, which its home does not have. Restart pico to build it again.`,
            },
          ];
        }),
        last: Effect.flatMap(onDisk, (started) =>
          started === undefined
            ? Effect.succeed([])
            : started.page === content.id
              ? Effect.succeed(remember(started))
              : reopened,
        ),
      });
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer));
