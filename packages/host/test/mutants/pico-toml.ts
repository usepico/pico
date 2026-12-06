const report = "packages/host/src/boot-report.test.ts";
const toml = "packages/host/src/pico-toml.test.ts";
const defaults = "boots a home without pico.toml or state";
const unknownKeys = "warns about each top-level key other than plugins";

export default [
  {
    id: "a missing pico.toml fails the boot",
    file: "packages/host/src/api/pico-toml.ts",
    find: 'Effect.catchIf(isNotFound, () => Effect.succeed(""))',
    replace: "Effect.tap(() => Effect.void)",
    catcher: { test: report, title: defaults },
  },
  {
    id: "a parse error loses its line and column",
    file: "packages/host/src/api/pico-toml.ts",
    find: "position.exec(message) ?? []",
    replace: "[]",
    catcher: { test: toml, title: "stops parsing" },
  },
  {
    id: "a parse error reports its line as its column",
    file: "packages/host/src/api/pico-toml.ts",
    find: "column: Number(column)",
    replace: "column: Number(line)",
    catcher: { test: toml, title: "stops parsing" },
  },
  {
    id: "a parse error's message leaves out where it is",
    file: "packages/host/src/api/pico-toml.ts",
    find: "` at line ${this.at.line}, column ${this.at.column}`",
    replace: '""',
    catcher: { test: toml, title: "stops parsing" },
  },
  {
    id: "plugins that is not a table reads as tables",
    file: "packages/host/src/api/pico-toml.ts",
    find: "  if (!isTable(plugins))\n",
    replace: "  if (false)\n",
    catcher: { test: toml, title: "fails the boot when plugins in pico.toml is not a table" },
  },
  {
    id: "a date counts as a table",
    file: "packages/host/src/api/pico-toml.ts",
    find: "Predicate.isObject(value) && !Predicate.isDate(value)",
    replace: "Predicate.isObject(value)",
    catcher: {
      test: toml,
      title: "turns a plugin off when its entry under plugins is not a table",
    },
  },
  {
    id: "pico.toml's other top-level keys pass without a warning",
    file: "packages/host/src/api/pico-toml.ts",
    find: '.filter((key) => key !== "plugins")',
    replace: ".filter(() => false)",
    catcher: { test: toml, title: unknownKeys },
  },
  {
    id: "plugins counts as an unknown top-level key",
    file: "packages/host/src/api/pico-toml.ts",
    find: '.filter((key) => key !== "plugins")',
    replace: ".filter(() => true)",
    catcher: { test: toml, title: unknownKeys },
  },
];
