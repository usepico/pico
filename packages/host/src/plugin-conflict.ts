import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type { HostOffReason, Located } from "./api/plugin-report.ts";
import { placeOf } from "./found-plugin.ts";
import { nameOf } from "./plugin-name.ts";

export type Clashes = ReadonlyMap<string, HostOffReason>;

const locatedPlace = (plugin: Located) => (plugin._tag === "Host" ? "the host" : placeOf(plugin));

const clashesBy = (
  plugins: ReadonlyArray<Located>,
  key: (plugin: Located) => string,
  reason: (shared: string, others: Arr.NonEmptyReadonlyArray<Located>) => HostOffReason,
  defect: (shared: string, group: ReadonlyArray<Located>) => string,
): Effect.Effect<Clashes> => {
  const groups = Object.entries(Arr.groupBy(plugins, key)).toSorted(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  const undecided = groups.find(
    ([, group]) => group.filter(({ _tag }) => _tag !== "Directory").length > 1,
  );
  if (undecided !== undefined) {
    const [shared, group] = undecided;
    return Effect.die(new Error(defect(shared, group)));
  }
  return Effect.succeed(
    new Map(
      groups.flatMap(([shared, group]) =>
        group.flatMap((plugin) => {
          const others = group.filter((other) => other !== plugin);
          return plugin._tag === "Directory" && Arr.isReadonlyArrayNonEmpty(others)
            ? [[plugin.dir, reason(shared, others)] as const]
            : [];
        }),
      ),
    ),
  );
};

export const idClashes = (plugins: ReadonlyArray<Located>) =>
  clashesBy(
    plugins,
    ({ id }) => id,
    (_, others) => ({ _tag: "DuplicateId", plugins: others }),
    (id, group) => `${id} is defined in more than one place: ${group.map(locatedPlace).join(", ")}`,
  );

export const nameClashes = (started: ReadonlyArray<Located>) =>
  clashesBy(
    started,
    ({ id }) => nameOf(id),
    (name, others) => ({ _tag: "SharedName", name, plugins: others }),
    (name, group) =>
      `${group.map((plugin) => `${plugin.id} (${locatedPlace(plugin)})`).join(", ")} would all start with the name ${name}, which names a plugin's data directory, keys and actions`,
  );
