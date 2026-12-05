import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PluginId } from "@pico/plugin-api";
import { placeOf } from "./found-plugin.ts";
import { nameOf } from "./plugin-name.ts";

const Located = Schema.Union([
  Schema.TaggedStruct("Directory", { id: PluginId, dir: Schema.String }),
  Schema.TaggedStruct("Builtin", { id: PluginId }),
  Schema.TaggedStruct("Host", { id: PluginId }),
]);
type Located = typeof Located.Type;

const locatedPlace = (plugin: Located) => (plugin._tag === "Host" ? "the host" : placeOf(plugin));

export class DuplicateId extends Schema.TaggedError<
  DuplicateId,
  { readonly brand: unique symbol }
>()("DuplicateId", { id: PluginId, plugins: Schema.Array(Located) }) {
  override get message() {
    return `${this.id} is defined in more than one place: ${this.plugins.map(locatedPlace).join(", ")}`;
  }
}

export class SharedName extends Schema.TaggedError<SharedName, { readonly brand: unique symbol }>()(
  "SharedName",
  { sharedName: Schema.String, plugins: Schema.Array(Located) },
) {
  override get message() {
    const plugins = this.plugins
      .map((plugin) => `${plugin.id} (${locatedPlace(plugin)})`)
      .join(", ");
    return `${plugins} would all start with the name ${this.sharedName}, which names a plugin's data directory, keys and actions`;
  }
}

export class PluginConflict extends Schema.TaggedError<
  PluginConflict,
  { readonly brand: unique symbol }
>()("PluginConflict", { reason: Schema.Union([DuplicateId, SharedName]) }) {
  override get message() {
    return this.reason.message;
  }
}

const firstShared = (
  plugins: ReadonlyArray<Located>,
  key: (plugin: Located) => string,
): Arr.NonEmptyReadonlyArray<Located> | undefined =>
  Object.entries(Arr.groupBy(plugins, key))
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .find(([, group]) => group.length > 1)?.[1];

export const uniqueIds = (plugins: ReadonlyArray<Located>) => {
  const shared = firstShared(plugins, ({ id }) => id);
  return shared === undefined
    ? Effect.void
    : Effect.fail(
        new PluginConflict({
          reason: new DuplicateId({ id: shared[0].id, plugins: shared }),
        }),
      );
};

export const uniqueNames = (started: ReadonlyArray<Located>) => {
  const shared = firstShared(started, ({ id }) => nameOf(id));
  return shared === undefined
    ? Effect.void
    : Effect.fail(
        new PluginConflict({
          reason: new SharedName({ sharedName: nameOf(shared[0].id), plugins: shared }),
        }),
      );
};
