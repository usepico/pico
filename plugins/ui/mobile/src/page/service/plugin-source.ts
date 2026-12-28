import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Schema from "effect/Schema";
import { DaemonApi } from "@usepico/daemon/api";
import { type PageContent, Started } from "@usepico/page-build/page";
import { Daemon } from "@usepico/ui/client";
import { type ImportEntry, listedFrom, PluginSource } from "@usepico/ui-page/front-end";

const StartedJson = Schema.fromJsonString(Started);
const startedKey = "pico/ui/started";

// The plugins of the page the app shows, with the on and off that pico last answered, which stay on the device
// for a start while pico is stopped. The page may be an older one than pico runs: its plugins go on, and the
// rows pico now has off are handled as the desktop window handles them.
export const pagePlugins = ({
  content,
  importEntry,
  keyPrefix,
}: {
  readonly content: PageContent;
  readonly importEntry: ImportEntry;
  readonly keyPrefix: string;
}) =>
  Layer.effect(
    PluginSource,
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const store = KeyValueStore.prefix(yield* KeyValueStore.KeyValueStore, keyPrefix);
      const list = listedFrom(content, importEntry);
      return PluginSource.of({
        now: daemon.call(DaemonApi.actions.plugins, {}).pipe(
          Effect.tap((started) =>
            Effect.ignore(
              Effect.flatMap(Schema.encodeEffect(StartedJson)(started), (json) =>
                store.set(startedKey, json),
              ),
            ),
          ),
          Effect.map(list),
        ),
        last: store.get(startedKey).pipe(
          Effect.flatMap((json) =>
            json === undefined
              ? Effect.succeed([])
              : Effect.map(Schema.decodeEffect(StartedJson)(json), list),
          ),
          Effect.orElseSucceed(() => []),
        ),
      });
    }),
  );
