import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { until } from "./daemon-process.ts";

interface Caller {
  readonly Call: (payload: {
    readonly action: string;
    readonly input: Schema.Json;
  }) => Effect.Effect<unknown, unknown>;
}

export type Step = {
  readonly action: string;
  readonly input: Schema.Json;
};

const Started = Schema.Struct({
  _tag: Schema.Literal("Success"),
  output: Schema.Struct({ session: Schema.String }),
});

const Json = Schema.fromJsonString(Schema.Unknown);

export interface Stored {
  readonly kind: string;
  readonly data: unknown;
}

export const jsonOf = Schema.decodeUnknownSync(Json);

export const revisionIn = (value: unknown) =>
  Schema.decodeUnknownSync(Schema.Struct({ revision: Schema.String }))(value).revision;

export const entriesOf = (home: string, session: string): ReadonlyArray<Stored> => {
  const db = new Database(`${home}/state/pico.db`, { readonly: true });
  try {
    // A daemon that closes or opens pico.db during a restart holds it for a moment.
    db.run("PRAGMA busy_timeout = 5000");
    return db
      .query<{ kind: string; data: string }, [string]>(
        "SELECT kind, data FROM entries WHERE session_id = ? ORDER BY seq",
      )
      .all(session)
      .map(({ kind, data }) => ({ kind, data: jsonOf(data) }));
  } finally {
    db.close();
  }
};

export const everyRowOf = (home: string): ReadonlyArray<string> => {
  const db = new Database(`${home}/state/pico.db`, { readonly: true });
  try {
    db.run("PRAGMA busy_timeout = 5000");
    const tables = db
      .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all();
    return tables.flatMap(({ name }) =>
      db
        .query<Record<string, unknown>, []>(`SELECT * FROM "${name}"`)
        .all()
        .map((row) => `${name} ${JSON.stringify(row)}`),
    );
  } finally {
    db.close();
  }
};

export const runEnded = (home: string, session: string) =>
  until(
    Effect.sync(() => entriesOf(home, session).some(({ kind }) => kind === "run-end")),
    `the run of ${session} to end`,
    "40 seconds",
  );

export const scriptStarted = (client: Caller, steps: ReadonlyArray<ReadonlyArray<Step>>) =>
  Effect.map(
    client.Call({ action: "script_start", input: { steps } }),
    (started) => Schema.decodeUnknownSync(Started)(started).output.session,
  );

export const scripted = (client: Caller, home: string, steps: ReadonlyArray<ReadonlyArray<Step>>) =>
  Effect.gen(function* () {
    const session = yield* scriptStarted(client, steps);
    yield* runEnded(home, session);
    return session;
  });

const Seen = Schema.Array(
  Schema.Struct({ call: Schema.String, failed: Schema.Boolean, text: Schema.String }),
);

export const seenIn = (home: string) =>
  Effect.promise(() => Bun.file(`${home}/data/script/seen.json`).json()).pipe(
    Effect.map(Schema.decodeUnknownSync(Seen)),
  );

const Offered = Schema.Array(
  Schema.Struct({ name: Schema.String, expose: Schema.String, description: Schema.String }),
);

export const offeredIn = (home: string) =>
  Effect.promise(() => Bun.file(`${home}/data/script/offered.json`).json()).pipe(
    Effect.map(Schema.decodeUnknownSync(Offered)),
  );

const ModelCalls = Schema.Array(
  Schema.Struct({ pid: Schema.Int, at: Schema.Int, step: Schema.Int }),
);

export const modelCallsIn = (home: string) =>
  Effect.promise(() => Bun.file(`${home}/data/script/model-calls.json`).json()).pipe(
    Effect.map(Schema.decodeUnknownSync(ModelCalls)),
  );
