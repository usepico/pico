import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { PluginId } from "@pico/plugin-api";

const Located = Schema.Struct({ id: PluginId, dir: Schema.String });
type Located = typeof Located.Type;

export class DuplicateId extends Schema.TaggedError<
  DuplicateId,
  { readonly brand: unique symbol }
>()("DuplicateId", { id: PluginId, dirs: Schema.Array(Schema.String) }) {
  override get message() {
    return `${this.id} is defined in more than one plugin directory: ${this.dirs.join(", ")}`;
  }
}

export class SharedName extends Schema.TaggedError<SharedName, { readonly brand: unique symbol }>()(
  "SharedName",
  { sharedName: Schema.String, plugins: Schema.Array(Located) },
) {
  override get message() {
    const plugins = this.plugins.map(({ id, dir }) => `${id} (${dir})`).join(", ");
    return `${plugins} would all start with the name ${this.sharedName}, which names a plugin's data directory, keys and actions; turn all but one off`;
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
          reason: new DuplicateId({ id: shared[0].id, dirs: shared.map(({ dir }) => dir) }),
        }),
      );
};

const nameOf = (id: PluginId) => id.slice(id.indexOf("/") + 1);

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
