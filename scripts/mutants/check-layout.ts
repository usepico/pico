export default [
  {
    id: "service files: declarations go unchecked",
    file: "scripts/service-files.ts",
    find: `    ...declared
      .filter(({ name, path }) => stem(path) !== kebab(name))`,
    replace: `    ...declared
      .filter(() => false)`,
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails each service declared outside the file named for it",
    },
  },
  {
    id: "service files: function-form declarations go unseen",
    file: "scripts/service-files.ts",
    find: `holder?.type === "VariableDeclarator" && holder.id.type === "Identifier"`,
    replace: "false",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails each service declared outside the file named for it",
    },
  },
  {
    id: "service files: only the Context alias counts",
    file: "scripts/service-files.ts",
    find: "const module = namespaces.get(callee.object.name);",
    replace: `const module = { Context: "effect/Context", Layer: "effect/Layer" }[callee.object.name];`,
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails each service declared outside the file named for it",
    },
  },
  {
    id: "service files: kebab keeps words together",
    file: "scripts/service-files.ts",
    find: `    .replace(/([a-z0-9])([A-Z])/gu, "$1-$2")\n`,
    replace: "",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "passes each service declared in the file named for it",
    },
  },
  {
    id: "service files: X.of is no implementation",
    file: "scripts/service-files.ts",
    find: `callee.property.name === "of"`,
    replace: `callee.property.name === "off"`,
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails a service implemented outside the file named for it",
    },
  },
  {
    id: "service files: Layer.succeed is no implementation",
    file: "scripts/service-files.ts",
    find: `"effect/Layer": new Set(["effect", "succeed", "sync"]),`,
    replace: `"effect/Layer": new Set(["effect", "sync"]),`,
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails a service implemented outside the file named for it",
    },
  },
  {
    id: "service files: implementations go unchecked",
    file: "scripts/service-files.ts",
    find: `    ...implemented
      .filter(({ name, path }) => stem(path) !== kebab(name))`,
    replace: `    ...implemented
      .filter(() => false)`,
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails a service implemented outside the file named for it",
    },
  },
  {
    id: "service files: test code counts",
    file: "scripts/check-layout.ts",
    find: "    if (test) continue;\n",
    replace: "",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "lets test code declare and implement services anywhere",
    },
  },
  {
    id: "line caps: comments count as code",
    file: "scripts/line-caps.ts",
    find: "for (const { start, end } of ast.comments ?? [])",
    replace: "for (const { start, end } of [])",
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "passes files at their cap however many blank and comment lines they hold",
    },
  },
  {
    id: "line caps: a test file may have 601",
    file: "scripts/line-caps.ts",
    find: "export const caps = { source: 300, test: 600 } as const;",
    replace: "export const caps = { source: 300, test: 601 } as const;",
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "fails a test file over 600 code lines with the steps to shrink it",
    },
  },
  {
    id: "line caps: a source file gets the test cap",
    file: "scripts/line-caps.ts",
    find: "const cap = test ? caps.test : caps.source;",
    replace: "const cap = caps.test;",
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "fails a source file over 300 code lines with the steps to split it by concept",
    },
  },
  {
    id: "line caps: a test/ helper gets the source cap",
    file: "scripts/check-layout.ts",
    find: String.raw`/\.test\.tsx?$/u.test(path) || /(?:^|\/)test\//u.test(path);`,
    replace: String.raw`/\.test\.tsx?$/u.test(path);`,
    catcher: {
      test: "scripts/line-caps.test.ts",
      title: "counts a test/ helper as test code",
    },
  },
  {
    id: "export lists: a stale list passes",
    file: "scripts/export-lists.ts",
    find: "if (list === committed) return [];",
    replace: "if (list !== undefined) return [];",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "fails a list that is stale or missing",
    },
  },
  {
    id: "export lists: export * from a dependency is skipped",
    file: "scripts/export-lists.ts",
    find: `if (!source.startsWith("."))
        throw new Unlisted(`,
    replace: `if (!source.startsWith(".")) continue;
      if (false)
        throw new Unlisted(`,
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "fails an entry whose names it cannot know instead of skipping them",
    },
  },
  {
    id: "export lists: a type-only re-export of a value is unmarked",
    file: "scripts/export-lists.ts",
    find: 'const only = typeOnly || specifier.exportKind === "type";',
    replace: "const only = typeOnly;",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "passes a list that names each export of each entry with its kind",
    },
  },
  {
    id: "export lists: a list for a package without exports passes",
    file: "scripts/export-lists.ts",
    find: "if (list === committed) return [];",
    replace: "if (list === committed || list === undefined) return [];",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "fails a list kept for a package without exports",
    },
  },
  {
    id: "schema SQL: allowed anywhere",
    file: "scripts/check-layout.ts",
    find: `segments(path).includes("migrations")
    ? []`,
    replace: `true
    ? []`,
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: lowercase passes",
    file: "scripts/check-layout.ts",
    find: "(?:TABLE|INDEX|TRIGGER|VIEW)\\b/giu;",
    replace: "(?:TABLE|INDEX|TRIGGER|VIEW)\\b/gu;",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails schema SQL outside migrations/",
    },
  },
  {
    id: "schema SQL: migrations/ fails too",
    file: "scripts/check-layout.ts",
    find: `segments(path).includes("migrations")
    ? []`,
    replace: `segments(path).includes("no-such-dir")
    ? []`,
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes schema SQL under migrations/ and in test code",
    },
  },
  {
    id: "owned imports: SqliteClient has no owner",
    file: "scripts/check-layout.ts",
    find: `  { module: "@effect/sql-sqlite-bun", owners: ["database.ts"] },\n`,
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails a value import of an owned module outside its owners",
    },
  },
  {
    id: "owned imports: type-only imports count",
    file: "scripts/check-layout.ts",
    find: `if (node.importKind !== "type" && (node.specifiers.length === 0 || values.length > 0))`,
    replace: "if (true)",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes owners, type-only imports and test code",
    },
  },
  {
    id: "owned imports: a file under migrations/ is no owner",
    file: "scripts/check-layout.ts",
    find: "? segments(path).slice(0, -1).includes(owner.slice(0, -1))",
    replace: "? false",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "passes owners, type-only imports and test code",
    },
  },
  {
    id: "package.json: an imports field passes",
    file: "scripts/package-exports.ts",
    find: "  imports: Schema.optional(Schema.Unknown),\n",
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails an imports field and a pattern in an exports key or target",
    },
  },
  {
    id: "package.json: a pattern in an exports key passes",
    file: "scripts/check-layout.ts",
    find: `...(key.includes("*") ? [key] : []),`,
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails an imports field and a pattern in an exports key or target",
    },
  },
  {
    id: "file names: utils.ts passes",
    file: "scripts/check-layout.ts",
    find: `  "utils.ts",\n`,
    replace: "",
    catcher: {
      test: "scripts/check-layout.test.ts",
      title: "fails source code in a file named utils.ts",
    },
  },
];
