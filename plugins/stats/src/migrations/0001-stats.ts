import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  cwd TEXT NOT NULL,
  parent TEXT,
  parent_known INTEGER NOT NULL CHECK (parent_known IN (0, 1)),
  CHECK (parent IS NULL OR parent_known = 1)
) STRICT`;
  yield* sql`CREATE TABLE inputs (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  session TEXT NOT NULL,
  at INTEGER NOT NULL,
  sender TEXT NOT NULL,
  notice INTEGER NOT NULL,
  PRIMARY KEY (source, id)
) STRICT`;
  yield* sql`CREATE TABLE runs (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  session TEXT NOT NULL,
  started_at INTEGER,
  ended_at INTEGER NOT NULL,
  end TEXT NOT NULL,
  PRIMARY KEY (source, id)
) STRICT`;
  yield* sql`CREATE TABLE requests (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  session TEXT,
  started_at INTEGER,
  at INTEGER NOT NULL,
  purpose TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  effort TEXT,
  input ANY,
  output ANY,
  cache_read ANY,
  cache_write ANY,
  cost REAL,
  error TEXT,
  PRIMARY KEY (source, id)
) STRICT`;
  yield* sql`CREATE INDEX requests_at ON requests (at)`;
  yield* sql`CREATE INDEX requests_session ON requests (session)`;
  yield* sql`CREATE TABLE tools (
  source TEXT NOT NULL,
  id TEXT NOT NULL,
  session TEXT NOT NULL,
  started_at INTEGER,
  at INTEGER NOT NULL,
  action TEXT,
  failed INTEGER NOT NULL,
  PRIMARY KEY (source, id)
) STRICT`;
  yield* sql`CREATE TABLE sources (
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  position TEXT,
  PRIMARY KEY (source, kind)
) STRICT`;
  yield* sql`CREATE TABLE deletions (
  session TEXT PRIMARY KEY,
  deleted_at INTEGER NOT NULL
) STRICT`;
  yield* sql`CREATE TABLE witnessed (
  session TEXT NOT NULL,
  source TEXT NOT NULL,
  kind TEXT NOT NULL,
  PRIMARY KEY (session, source, kind)
) STRICT`;
  yield* sql`CREATE VIEW complete_since AS
SELECT s.kind AS kind, max(d.deleted_at) AS since
FROM sources AS s
LEFT JOIN deletions AS d ON NOT EXISTS (
  SELECT 1 FROM witnessed AS w
  WHERE w.session = d.session AND w.source = s.source AND w.kind = s.kind
)
GROUP BY s.kind`;
});
