import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE executions (
  id TEXT PRIMARY KEY,
  automation TEXT NOT NULL,
  parent TEXT REFERENCES executions (id) ON DELETE SET NULL,
  compensates INTEGER NOT NULL,
  payload TEXT NOT NULL,
  label TEXT,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  interrupting INTEGER NOT NULL DEFAULT 0,
  result TEXT NOT NULL DEFAULT 'null',
  error TEXT NOT NULL DEFAULT 'null',
  error_line TEXT,
  started INTEGER NOT NULL,
  ended INTEGER
) STRICT`;
  yield* sql`CREATE INDEX executions_automation ON executions (automation)`;
  yield* sql`CREATE INDEX executions_parent ON executions (parent)`;
  yield* sql`CREATE INDEX executions_running ON executions (automation) WHERE status = 'running'`;
  yield* sql`CREATE INDEX executions_ended ON executions (automation) WHERE status <> 'running'`;
  yield* sql`CREATE TABLE uses (
  user TEXT NOT NULL REFERENCES executions (id) ON DELETE CASCADE,
  used TEXT NOT NULL REFERENCES executions (id) ON DELETE CASCADE,
  PRIMARY KEY (user, used)
) STRICT, WITHOUT ROWID`;
  yield* sql`CREATE INDEX uses_used ON uses (used)`;
  yield* sql`CREATE TABLE steps (
  execution TEXT NOT NULL REFERENCES executions (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'succeeded', 'failed', 'interrupted')),
  result TEXT NOT NULL DEFAULT 'null',
  error TEXT NOT NULL DEFAULT 'null',
  started INTEGER NOT NULL,
  ended INTEGER,
  UNIQUE (execution, name, attempt)
) STRICT`;
  yield* sql`CREATE TABLE log (
  seq INTEGER PRIMARY KEY,
  execution TEXT NOT NULL REFERENCES executions (id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  level TEXT NOT NULL,
  step TEXT,
  attempt INTEGER,
  text TEXT NOT NULL
) STRICT`;
  yield* sql`CREATE INDEX log_execution ON log (execution)`;
  yield* sql`CREATE TABLE slots (
  execution TEXT NOT NULL REFERENCES executions (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  "group" TEXT NOT NULL,
  priority INTEGER NOT NULL,
  state TEXT NOT NULL DEFAULT 'waiting' CHECK (state IN ('waiting', 'held')),
  since INTEGER NOT NULL,
  UNIQUE (execution, name)
) STRICT`;
  yield* sql`CREATE TABLE crons (
  automation TEXT PRIMARY KEY,
  due INTEGER NOT NULL,
  expressions TEXT NOT NULL,
  chosen INTEGER CHECK (chosen IN (0, 1))
) STRICT`;
  yield* sql`CREATE TABLE retention (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  newest_deleted INTEGER NOT NULL
) STRICT`;
});
