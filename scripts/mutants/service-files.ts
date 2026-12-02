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
    find: 'return namespace?.name === "*"\n      ? { module: namespace.module, name: callee.property.name }\n      : undefined;',
    replace:
      'return callee.object.name === "Context" || callee.object.name === "Layer"\n      ? { module: `effect/${callee.object.name}`, name: callee.property.name }\n      : undefined;',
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
    id: "service files: imports are not followed",
    file: "scripts/service-files.ts",
    find: ": bound(module, binding, seen);",
    replace: ": undefined;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "follows an alias, a namespace import and re-exports",
    },
  },
  {
    id: "service files: a namespace member names no service",
    file: "scripts/service-files.ts",
    find: 'if (namespace?.name !== "*") return undefined;',
    replace: "return undefined;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "follows an alias, a namespace import and re-exports",
    },
  },
  {
    id: "service files: export * is not followed",
    file: "scripts/service-files.ts",
    find: "for (const source of module.exportAll) {",
    replace: "for (const source of []) {",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "follows an alias, a namespace import and re-exports",
    },
  },
  {
    id: "service files: any binding with a service's name is the service",
    file: "scripts/service-files.ts",
    find: "? services.get(`${module.path}#${name}`)",
    replace: "? [...services.values()].find((site) => site.name === name)",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "passes an object that shares a service's name",
    },
  },
  {
    id: "service files: a package name resolves to no file",
    file: "scripts/package-exports.ts",
    find: "return pkg?.entries.get(`.${specifier.slice(pkg.name?.length)}`)?.[0];",
    replace: "return undefined;",
    catcher: {
      test: "scripts/service-files.test.ts",
      title: "fails a service implemented outside the file named for it",
    },
  },
];
