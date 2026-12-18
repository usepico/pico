import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { DaemonTree } from "./tree.ts";

// The texts Device and Image nodes fetch, which this device keeps by their SHA-256 while a kept row
// names them.

export const textsOf = (tree: DaemonTree, into: Set<string>): Set<string> => {
  if (typeof tree === "string" || tree._tag === "Gap") return into;
  const { node } = tree;
  if (node.t === "Device") into.add(node.p.module.sha256);
  if (node.t === "Image" && "sha256" in node.p.src) into.add(node.p.src.sha256);
  for (const child of tree.children) textsOf(child, into);
  return into;
};

export const collectTexts = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM texts WHERE sha256 NOT IN (SELECT sha256 FROM row_texts)`;
});

const Texts = Schema.Array(Schema.Struct({ text: Schema.String }));

export const readText = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* Schema.decodeUnknownEffect(Texts)(
      yield* sql`SELECT text FROM texts WHERE sha256 = ${sha256}`,
    );
    return row?.text;
  });

export const writeText = (sha256: string, text: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`INSERT INTO texts (sha256, text) VALUES (${sha256}, ${text})
      ON CONFLICT (sha256) DO UPDATE SET text = excluded.text`;
  });

export const dropText = (sha256: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`DELETE FROM texts WHERE sha256 = ${sha256}`;
  });
