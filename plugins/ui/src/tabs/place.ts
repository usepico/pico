import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

// Where this tab's reader left what the tab shows now, kept on this device. The value is whatever the
// plugin that draws the tab's content gave to keep, so the plugin decodes last with its own schema and
// treats a value it cannot read as null. Both answer from memory, which a shell loads before it draws the
// first tab. A shell that keeps nothing, such as the phone's today, gives this default.
export const TabPlace = Context.Reference<{
  readonly last: Effect.Effect<Schema.Json | null>;
  readonly keep: (place: Schema.Json) => Effect.Effect<void>;
}>("pico/ui/TabPlace", {
  defaultValue: () => ({ last: Effect.succeed(null), keep: () => Effect.void }),
});
