import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Call } from "@usepico/ui-api";
import { problemOf } from "./contain.tsx";
import {
  type Change,
  evict,
  markShown,
  readRoots,
  rowToKeep,
  showView,
  viewKey,
  writeRoots,
  writeView,
} from "./kept.ts";
import { collect, dropText, readText, writeRendered, writeText } from "./kept-texts.ts";
import { migrate } from "./migrate.ts";
import type { ShownRow } from "./rows.ts";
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

export type Rows = ReadonlyMap<string, ShownRow>;

// A view while a Subscribe shows it. Until release, the store keeps its rows from eviction.
export interface KeptView {
  // The rows this device kept from when it last showed the view, or undefined when it kept none.
  readonly rows: Promise<Rows | undefined>;
  // Keeps the rows the view shows now in place of those kept before.
  readonly keep: (rows: Rows) => void;
  readonly release: () => void;
}

export interface ClientStore {
  readonly saved: (key: DeviceKey) => Promise<Saved>;
  readonly roots: () => Promise<ReadonlyArray<Call> | undefined>;
  readonly keepRoots: (roots: ReadonlyArray<Call>) => void;
  // Shows the view: it counts as the most recently shown.
  readonly view: (call: Call) => KeptView;
  // Keeps the texts a Device's last render fetches while a kept row names the Device, by the id
  // deviceId gives its node.
  readonly rendered: (device: string, texts: ReadonlyArray<string>) => void;
  // The text kept by the SHA-256 its node names, as it was kept: the caller checks it.
  readonly text: (sha256: string) => Promise<string | undefined>;
  readonly keepText: (sha256: string, text: string) => void;
  readonly dropText: (sha256: string) => void;
}

export interface Limits {
  // How many bytes the kept rows of all views may take.
  readonly viewBytes: number;
}

const defaultLimits: Limits = { viewBytes: 32 * 1024 * 1024 };

// What a window knows of a view it shows, or still writes the rows of.
interface Known {
  mounts: number;
  // What the database held for the view when the window first showed it: its rows, undefined when
  // it held none, or unknown when reading failed.
  readonly read: Promise<Rows | undefined | "unknown">;
  // The rows the database holds since this window last wrote them.
  written: Rows | undefined;
  // The rows the view showed last.
  latest: Rows | undefined;
  writing: boolean;
}

const changeOf = (base: Rows | undefined | "unknown", next: Rows): Change | undefined => {
  if (base === undefined || base === "unknown")
    return { _tag: "All", rows: [...next.values()].map(rowToKeep) };
  const put = [...next.values()].filter((row) => base.get(row.key) !== row);
  const dropped = [...base.keys()].filter((key) => !next.has(key));
  return put.length === 0 && dropped.length === 0
    ? undefined
    : { _tag: "Some", put: put.map(rowToKeep), dropped };
};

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

// Opens the shell's database through its driver, and keeps there each value Device code saves and
// what this device showed. A Device reads its value before it mounts; after that, the latest save for its key is in memory,
// so a Device that mounts again reads it even before SQLite has it.
export const clientStore = (driver: SqlDriver, limits: Limits = defaultLimits): ClientStore => {
  const runtime = ManagedRuntime.make(sqlClientLayer(driver));
  const warn = (message: string) => void runtime.runFork(Effect.logWarning(message));
  const ready = runtime.runPromise(Effect.andThen(migrate, collect));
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
  const known = new Map<string, Known>();
  const evictNow = () => run(evict(limits.viewBytes, (view) => known.has(view)));
  const forget = (id: string, view: Known) => {
    if (view.mounts !== 0 || view.writing || known.get(id) !== view) return;
    known.delete(id);
    evictNow().catch((error: unknown) => warn(`Cannot drop old views: ${problemOf(error)}`));
  };
  // Writes the rows the view showed last, until the database holds them; a write that fails
  // leaves the next keep to try again.
  const write = async (id: string, view: Known) => {
    if (view.writing) return;
    view.writing = true;
    try {
      for (;;) {
        const base = view.written ?? (await view.read);
        const next = view.latest;
        if (next === undefined || next === base) return;
        const change = changeOf(base, next);
        if (change !== undefined) await run(writeView(id, change));
        view.written = next;
        await evictNow();
      }
    } catch (error) {
      warn(`Cannot keep the rows of ${id}: ${problemOf(error)}`);
    } finally {
      view.writing = false;
      forget(id, view);
    }
  };
  const quietly =
    <A>(what: string, otherwise: A) =>
    (error: unknown) => {
      warn(`Cannot ${what}: ${problemOf(error)}`);
      return otherwise;
    };
  return {
    roots: () => run(readRoots).catch(quietly("read the kept roots", undefined)),
    keepRoots: (roots) =>
      void run(writeRoots(JSON.stringify(roots))).catch(quietly("keep the roots", undefined)),
    view: (call) => {
      const id = viewKey(call);
      const found = known.get(id);
      const view: Known = found ?? {
        mounts: 0,
        read: run(showView(id)).catch(quietly(`read the kept rows of ${id}`, "unknown" as const)),
        written: undefined,
        latest: undefined,
        writing: false,
      };
      if (found === undefined) known.set(id, view);
      else void run(markShown(id)).catch(quietly(`mark ${id} shown`, undefined));
      view.mounts += 1;
      let released = false;
      return {
        rows:
          view.latest === undefined
            ? view.read.then((rows) => (rows === "unknown" ? undefined : rows))
            : Promise.resolve(view.latest),
        keep: (rows) => {
          if (released) return;
          view.latest = rows;
          void write(id, view);
        },
        release: () => {
          if (released) return;
          released = true;
          view.mounts -= 1;
          forget(id, view);
        },
      };
    },
    rendered: (device, texts) =>
      void run(writeRendered(device, texts)).catch(
        quietly("keep the images a Device drew", undefined),
      ),
    text: (sha256) =>
      run(readText(sha256)).catch(quietly(`read the kept text ${sha256}`, undefined)),
    keepText: (sha256, text) =>
      void run(writeText(sha256, text)).catch(quietly(`keep the text ${sha256}`, undefined)),
    dropText: (sha256) =>
      void run(dropText(sha256)).catch(quietly(`drop the text ${sha256}`, undefined)),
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
