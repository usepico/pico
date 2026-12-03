export default [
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
    id: "export lists: export type * keeps values",
    file: "scripts/export-lists.ts",
    find: "typeOnly: (typeOnly || entry.typeOnly) &&",
    replace: "typeOnly: entry.typeOnly &&",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "marks a name type-only when export type *",
    },
  },
  {
    id: "export lists: a dependency's type re-export is unmarked",
    file: "scripts/export-lists.ts",
    find: "kinds.some((kind) => !typeKinds.has(kind))",
    replace: 'kinds.some((kind) => !typeKinds.has(kind) && !kind.startsWith("from "))',
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "marks a name type-only when export type *",
    },
  },
  {
    id: "export lists: the stale message names the package as a possessive",
    file: "scripts/export-lists.ts",
    find: "the change to the exports of ${pkg}.",
    replace: "the change to ${pkg}'s exports.",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "fails a list that is stale or missing",
    },
  },
  {
    id: "export lists: export * overrides an explicit export",
    file: "scripts/export-lists.ts",
    find: "if (!exported.has(name) && !ambiguous.has(name)) exported.set(name, entry);",
    replace: "if (!ambiguous.has(name)) exported.set(name, entry);",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "resolves star exports as modules do",
    },
  },
  {
    id: "export lists: two stars that bind a name differently still export it",
    file: "scripts/export-lists.ts",
    find: "if (before !== undefined && before.origin !== entry.origin) ambiguous.add(name);",
    replace: "void before;",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "resolves star exports as modules do",
    },
  },
  {
    id: "export lists: a re-export is its own binding",
    file: "scripts/export-lists.ts",
    find: "return { ...found, typeOnly: typeOnly || found.typeOnly };",
    replace: "return { ...found, typeOnly: typeOnly || found.typeOnly, origin: file };",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "resolves star exports as modules do",
    },
  },
  {
    id: "export lists: export type * of a binding a star also brings as a value makes it type-only",
    file: "scripts/export-lists.ts",
    find: "&& (before?.typeOnly ?? true),",
    replace: ",",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "resolves star exports as modules do",
    },
  },
  {
    id: "export lists: a named default export is a binding of its own",
    file: "scripts/export-lists.ts",
    find: 'origin: `${file}#${local ?? "default"}`,',
    replace: "origin: `${file}#default`,",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "resolves star exports as modules do",
    },
  },
  {
    id: "export lists: a re-export by a string name exports nothing",
    file: "scripts/export-lists.ts",
    find: "const local = nameOf(specifier.local);",
    replace: 'const local = specifier.local.type === "Identifier" ? specifier.local.name : "";',
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "passes a list that names each export of each entry with its kind",
    },
  },
  {
    id: "export lists: a dotted namespace goes unlisted",
    file: "scripts/export-lists.ts",
    find: 'return node.id.type === "StringLiteral" ? [] : [[outermost(node.id), "namespace"]];',
    replace: 'return node.id.type === "Identifier" ? [[node.id.name, "namespace"]] : [];',
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "passes a list that names each export of each entry with its kind",
    },
  },
  {
    id: "export lists: export import = is skipped",
    file: "scripts/export-lists.ts",
    find: 'if (statement.declaration?.type === "TSImportEqualsDeclaration")\n        throw new Unlisted(',
    replace: "if (false)\n        throw new Unlisted(",
    catcher: {
      test: "scripts/export-lists.test.ts",
      title: "fails an entry whose names it cannot know instead of skipping them",
    },
  },
];
