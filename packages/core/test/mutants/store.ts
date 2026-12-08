export default [
  {
    id: "create of an existing id fails even with its parent and cwd",
    file: "packages/core/src/store.ts",
    find: "            if (existing.parent === parent && existing.cwd === cwd) return;\n",
    replace: "",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "creating a session again with its parent and cwd succeeds",
    },
  },
  {
    id: "create of an existing id compares only its cwd",
    file: "packages/core/src/store.ts",
    find: "if (existing.parent === parent && existing.cwd === cwd) return;",
    replace: "if (existing.cwd === cwd) return;",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "creating a session again with its parent and cwd succeeds",
    },
  },
  {
    id: "create of an existing id compares only its parent",
    file: "packages/core/src/store.ts",
    find: "if (existing.parent === parent && existing.cwd === cwd) return;",
    replace: "if (existing.parent === parent) return;",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "creating a session again with its parent and cwd succeeds",
    },
  },
  {
    id: "create of an existing id with its parent and cwd writes the session again",
    file: "packages/core/src/store.ts",
    find: "if (existing.parent === parent && existing.cwd === cwd) return;",
    replace:
      "if (existing.parent === parent && existing.cwd === cwd) { yield* sql`DELETE FROM sessions WHERE id = ${id}`; } else",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "creating a session again with its parent and cwd succeeds",
    },
  },
  {
    id: "read takes at from nothing",
    file: "packages/core/src/store.ts",
    find: "created_at AS at",
    replace: "0 AS at",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "sent inputs read back as input entries",
    },
  },
  {
    id: "send stamps at without the Clock",
    file: "packages/core/src/store.ts",
    find: `duplicate: true };
            }
            const at = yield* Clock.currentTimeMillis;`,
    replace: `duplicate: true };
            }
            const at = 0;`,
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "sent inputs read back as input entries",
    },
  },
  {
    id: "sessionExists always true",
    file: "packages/core/src/store.ts",
    find: "(rows) => rows.length > 0",
    replace: "(rows) => rows.length >= 0",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "a created session exists",
    },
  },
  {
    id: "createSession skips the SessionExists check",
    file: "packages/core/src/store.ts",
    find: "            return yield* new SessionExists({ session: id });\n",
    replace: "",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with SessionExists",
    },
  },
  {
    id: "createSession upserts silently",
    file: "packages/core/src/store.ts",
    find: "            return yield* new SessionExists({ session: id });\n",
    replace: "",
    also: [
      {
        find: "INSERT INTO sessions",
        replace: "INSERT OR REPLACE INTO sessions",
      },
    ],
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with SessionExists",
    },
  },
  {
    id: "createSession replaces the session before it fails with SessionExists",
    file: "packages/core/src/store.ts",
    find: "          const existing = yield* sessionOf(id);\n          if (existing !== undefined) {\n            if (existing.parent === parent && existing.cwd === cwd) return;\n            return yield* new SessionExists({ session: id });\n          }\n",
    replace: `          const existed = yield* sessionExists(id);
`,
    also: [
      {
        find: "INSERT INTO sessions",
        replace: "INSERT OR REPLACE INTO sessions",
      },
      {
        find: "            VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})\n          `;\n",
        replace:
          "            VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})\n          `;\n          if (existed) return yield* new SessionExists({ session: id });\n",
      },
      {
        find: `      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
        replace: `      ((effect) => effect)(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
      },
    ],
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with SessionExists",
    },
  },
  {
    id: "createSession updates cwd before it fails with SessionExists",
    file: "packages/core/src/store.ts",
    find: "            return yield* new SessionExists({ session: id });\n",
    replace:
      "            yield* sql`UPDATE sessions SET cwd = ${cwd} WHERE id = ${id}`;\n            return yield* new SessionExists({ session: id });\n",
    also: [
      {
        find: `      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
        replace: `      ((effect) => effect)(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
      },
    ],
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "leaves that session's row in the file as it was",
    },
  },
  {
    id: "createSession updates created_at before it fails with SessionExists",
    file: "packages/core/src/store.ts",
    find: "            return yield* new SessionExists({ session: id });\n",
    replace:
      "            yield* sql`UPDATE sessions SET created_at = ${yield* Clock.currentTimeMillis} WHERE id = ${id}`;\n            return yield* new SessionExists({ session: id });\n",
    also: [
      {
        find: `      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
        replace: `      ((effect) => effect)(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
      },
    ],
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "leaves that session's row in the file as it was",
    },
  },
  {
    id: "createSession updates parent_id before it fails with SessionExists",
    file: "packages/core/src/store.ts",
    find: "            return yield* new SessionExists({ session: id });\n",
    replace:
      "            yield* sql`UPDATE sessions SET parent_id = ${parent ?? null} WHERE id = ${id}`;\n            return yield* new SessionExists({ session: id });\n",
    also: [
      {
        find: `      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
        replace: `      ((effect) => effect)(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
      },
    ],
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "leaves that session's row in the file as it was",
    },
  },
  {
    id: "createSession skips the parent check",
    file: "packages/core/src/store.ts",
    find: "if (parent !== undefined && !(yield* sessionExists(parent))) {",
    replace: "if (false) {",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with ParentNotFound",
    },
  },
  {
    id: "ParentNotFound names the parent as the session",
    file: "packages/core/src/store.ts",
    find: "new ParentNotFound({ session: id, parent })",
    replace: "new ParentNotFound({ session: parent, parent })",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with ParentNotFound",
    },
  },
  {
    id: "createSession writes the session before it fails with ParentNotFound",
    file: "packages/core/src/store.ts",
    find: "          if (parent !== undefined && !(yield* sessionExists(parent))) {\n            return yield* new ParentNotFound({ session: id, parent });\n          }\n          const at = yield* Clock.currentTimeMillis;\n          yield* sql`\n            INSERT INTO sessions (id, parent_id, cwd, created_at)\n            VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})\n          `;\n",
    replace:
      "          const at = yield* Clock.currentTimeMillis;\n          yield* sql`\n            INSERT INTO sessions (id, parent_id, cwd, created_at)\n            VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})\n          `;\n          if (parent !== undefined && !(yield* sessionExists(parent))) {\n            return yield* new ParentNotFound({ session: id, parent });\n          }\n",
    also: [
      {
        find: `      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
        replace: `      ((effect) => effect)(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
      },
      {
        file: "packages/core/src/database.ts",
        find: '"PRAGMA foreign_keys = ON",',
        replace: '"PRAGMA foreign_keys = OFF",',
      },
    ],
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "fails with ParentNotFound",
    },
  },
  {
    id: "send relies on the foreign key instead of SessionNotFound (never created)",
    file: "packages/core/src/store.ts",
    find: "SELECT id, 'input', ${data}, ${at} FROM sessions WHERE id = ${session}",
    replace: "VALUES (${session}, 'input', ${data}, ${at})",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "never created fails with SessionNotFound",
    },
  },
  {
    id: "send relies on the foreign key instead of SessionNotFound (deleted)",
    file: "packages/core/src/store.ts",
    find: "SELECT id, 'input', ${data}, ${at} FROM sessions WHERE id = ${session}",
    replace: "VALUES (${session}, 'input', ${data}, ${at})",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "after it is deleted fails with SessionNotFound",
    },
  },
  {
    id: "write before encoding",
    file: "packages/core/src/store.ts",
    find: "      encodeInput(input).pipe(",
    replace: "      Effect.succeed(JSON.stringify(input)).pipe(",
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "an input the Entry schema rejects",
    },
  },
  {
    id: "a resent input id with other text returns the first seq",
    file: "packages/core/src/store.ts",
    find: "if (first.text !== input.text || first.sender !== input.from)",
    replace: "if (first.sender !== input.from)",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "an input whose id the session already has",
    },
  },
  {
    id: "a resent input id from another plugin returns the first seq",
    file: "packages/core/src/store.ts",
    find: "if (first.text !== input.text || first.sender !== input.from)",
    replace: "if (first.text !== input.text)",
    catcher: {
      test: "packages/core/src/sessions-send.test.ts",
      title: "of an input id the session already has from another plugin",
    },
  },
  {
    id: "skip the idempotency lookup",
    file: "packages/core/src/store.ts",
    find: "            if (first !== undefined) {\n",
    replace: "            if (false) {\n",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "returns the first seq and adds nothing",
    },
  },
  {
    id: "idempotency lookup across all sessions",
    file: "packages/core/src/store.ts",
    find: "WHERE session_id = ${session} AND kind = 'input'",
    replace: "WHERE kind = 'input'",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "an input id another session already has",
    },
  },
  {
    id: "remove createSession's transaction",
    file: "packages/core/src/store.ts",
    find: `      sql.withTransaction(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
    replace: `      ((effect) => effect)(
        Effect.gen(function* () {
          const { id, parent, cwd } = session;`,
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "two creates of one id at once",
    },
  },
  {
    id: "read ignores after",
    file: "packages/core/src/store.ts",
    find: 'options?.after === undefined ? sql.literal("") : sql`AND seq > ${options.after}`',
    replace: 'sql.literal("")',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq",
    },
  },
  {
    id: "read ignores limit",
    file: "packages/core/src/store.ts",
    find: 'options?.limit === undefined ? sql.literal("")',
    replace: 'true ? sql.literal("")',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq",
    },
  },
  {
    id: "read in descending seq order",
    file: "packages/core/src/store.ts",
    find: 'sql.literal(options?.order === "desc" ? "DESC" : "ASC")',
    replace: 'sql.literal(options?.order === "asc" ? "ASC" : "DESC")',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq",
    },
  },
  {
    id: "read without ORDER BY",
    file: "packages/core/src/store.ts",
    find: '      ORDER BY seq ${sql.literal(options?.order === "desc" ? "DESC" : "ASC")}\n',
    replace: "",
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "another index of the file orders entries otherwise",
    },
  },
  {
    id: "read ignores before",
    file: "packages/core/src/store.ts",
    find: 'options?.before === undefined ? sql.literal("") : sql`AND seq < ${options.before}`',
    replace: 'sql.literal("")',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq, before a seq",
    },
  },
  {
    id: "read includes the entry at before",
    file: "packages/core/src/store.ts",
    find: "sql`AND seq < ${options.before}`",
    replace: "sql`AND seq <= ${options.before}`",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq, before a seq",
    },
  },
  {
    id: "read ignores a descending order",
    file: "packages/core/src/store.ts",
    find: 'sql.literal(options?.order === "desc" ? "DESC" : "ASC")',
    replace: 'sql.literal("ASC")',
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq, before a seq",
    },
  },
  {
    id: "read takes a descending page from the oldest end",
    file: "packages/core/src/store.ts",
    find: ".pipe(Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(session, row))));",
    replace:
      '.pipe(Effect.map((rows) => options?.order === "desc" ? rows.toSorted((a, b) => b.seq - a.seq) : rows), Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(session, row))));',
    also: [
      {
        find: 'sql.literal(options?.order === "desc" ? "DESC" : "ASC")',
        replace: 'sql.literal("ASC")',
      },
    ],
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "read returns the entries after a seq, before a seq",
    },
  },
  {
    id: "read without after skips rows at seq 0",
    file: "packages/core/src/store.ts",
    find: 'options?.after === undefined ? sql.literal("") : sql`AND seq > ${options.after}`',
    replace: "sql`AND seq > ${options?.after ?? 0}`",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "one at seq 0 included" },
  },
  {
    id: "read without after skips a row whose seq is below 0",
    file: "packages/core/src/store.ts",
    find: 'options?.after === undefined ? sql.literal("") : sql`AND seq > ${options.after}`',
    replace: "sql`AND seq > ${options?.after ?? 0}`",
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "die with a CorruptEntry" },
  },
  {
    id: "read of a missing session fails",
    file: "packages/core/src/store.ts",
    find: "Effect.flatMap((rows) => Effect.forEach(rows, (row) => decodeRow(session, row)))",
    replace:
      "Effect.flatMap((rows) => rows.length === 0 ? Effect.fail(new SessionNotFound({ session })) : Effect.forEach(rows, (row) => decodeRow(session, row)))",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "reading a session that does not exist",
    },
  },
  {
    id: "skip a corrupt row instead of failing",
    file: "packages/core/src/store.ts",
    find: "Effect.forEach(rows, (row) => decodeRow(session, row))",
    replace: `Effect.forEach(rows, (row) => Effect.option(decodeRow(session, row))).pipe(
            Effect.map((entries) =>
              entries.flatMap((entry) => (entry._tag === "Some" ? [entry.value] : [])),
            ),
          )`,
    catcher: { test: "packages/core/src/pico-db.test.ts", title: "die with a CorruptEntry" },
  },
  {
    id: "create drops the parent",
    file: "packages/core/src/store.ts",
    find: "VALUES (${id}, ${parent ?? null}, ${cwd}, ${at})",
    replace: "VALUES (${id}, null, ${cwd}, ${at})",
    catcher: {
      test: "packages/core/src/storage-contract.test.ts",
      title: "deleting a session removes it, its descendants",
    },
  },
  {
    id: "session created_at without the Clock",
    file: "packages/core/src/store.ts",
    find: "          const at = yield* Clock.currentTimeMillis;\n          yield* sql`",
    replace: "          const at = 0;\n          yield* sql`",
    catcher: {
      test: "packages/core/src/pico-db.test.ts",
      title: "another connection reads committed sessions",
    },
  },
];
