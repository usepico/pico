import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { problemOf } from "./contain.tsx";
import { migrate } from "./migrate.ts";
import { type SqlDriver, sqlClientLayer } from "./sql.ts";

// Whose value a row holds: the plugin whose device code saved it and the component it exported.
export interface DeviceKey {
  readonly plugin: string;
  readonly export: string;
}

export interface Saved {
  // The value last saved for the key on this device, as a new copy on each call.
  readonly value: () => Schema.Json | undefined;
  readonly save: (value: unknown) => void;
}

export interface ClientStore {
  readonly saved: (key: DeviceKey) => Promise<Saved>;
}

// Reads each part of the value once, since a getter or a proxy can answer differently on each read,
// and writes the text itself, so no toJSON runs.
const textOf = (value: unknown): string => {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number" && Number.isFinite(value)) return JSON.stringify(value);
  if (typeof value !== "object") throw new TypeError("not JSON");
  if (Array.isArray(value)) {
    const items: Array<string> = [];
    const length = Number(value.length);
    for (let at = 0; at < length; at++) items.push(textOf(value[at]));
    return `[${items.join(",")}]`;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError("not JSON");
  const fields = Object.keys(value).map(
    (key) => `${JSON.stringify(key)}:${textOf(Reflect.get(value, key))}`,
  );
  return `{${fields.join(",")}}`;
};

// The JSON text of a value Device code saves, or undefined when it is not JSON or reading it throws,
// as reading a cycle does once the stack runs out.
const jsonText = (value: unknown): string | undefined => {
  try {
    return textOf(value);
  } catch {
    return undefined;
  }
};

const Stored = Schema.Array(Schema.Struct({ value: Schema.fromJsonString(Schema.Json) }));

const select = (key: DeviceKey) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* Schema.decodeUnknownEffect(Stored)(
      yield* sql`SELECT value FROM device_state WHERE plugin = ${key.plugin} AND export = ${key.export}`,
    );
    return rows[0]?.value;
  });

const upsert = (key: DeviceKey, text: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO device_state (plugin, export, value) VALUES (${key.plugin}, ${key.export}, ${text})
      ON CONFLICT (plugin, export) DO UPDATE SET value = excluded.value`;
  });

// Opens the shell's database through its driver, and keeps each value Device code saves there.
// A Device reads its value before it mounts; after that, the latest save for its key is in memory,
// so a Device that mounts again reads it even before SQLite has it.
export const clientStore = (driver: SqlDriver): ClientStore => {
  const runtime = ManagedRuntime.make(sqlClientLayer(driver));
  const warn = (message: string) => void runtime.runFork(Effect.logWarning(message));
  const ready = runtime.runPromise(migrate);
  ready.catch((error: unknown) => warn(`Cannot set up the client database: ${problemOf(error)}`));
  const run = <A, E>(work: Effect.Effect<A, E, SqlClient.SqlClient>): Promise<A> =>
    ready.then(() => runtime.runPromise(work));
  // The JSON text of each key's value this window has read or saved; undefined when none is saved.
  const texts = new Map<string, string | undefined>();
  const save = (key: DeviceKey, id: string, value: unknown) => {
    const what = `the value ${key.plugin}'s ${key.export} gave`;
    const text = jsonText(value);
    if (text === undefined) return warn(`Cannot save ${what}: it is not JSON`);
    texts.set(id, text);
    run(upsert(key, text)).catch((error: unknown) =>
      warn(`Cannot save ${what}: ${problemOf(error)}`),
    );
  };
  return {
    saved: (key) => {
      const id = JSON.stringify([key.plugin, key.export]);
      const read = texts.has(id)
        ? Promise.resolve()
        : run(select(key)).then(
            (value) => {
              if (!texts.has(id))
                texts.set(id, value === undefined ? undefined : JSON.stringify(value));
            },
            (error: unknown) =>
              warn(
                `Cannot read the value ${key.plugin}'s ${key.export} saved: ${problemOf(error)}`,
              ),
          );
      return read.then(() => ({
        value: () => {
          const text = texts.get(id);
          return text === undefined ? undefined : (JSON.parse(text) as Schema.Json);
        },
        save: (value) => save(key, id, value),
      }));
    },
  };
};
