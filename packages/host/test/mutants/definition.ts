const report = "packages/host/src/boot-report.test.ts";
const conflict = "packages/host/src/plugin-conflict.test.ts";
const misfits = "packages/host/src/definition.test.ts";
const thrown = "packages/host/src/thrown.test.ts";
const defaults = "boots a home without pico.toml or state";
const brokenId = "keeps Broken for a directory that did not load and has a builtin's id";
const unusable = "turns off each plugin whose default export core cannot use";
const textless = "turns off a plugin that throws a value with no text form";

export default [
  {
    id: "any default export counts as a definition",
    file: "packages/host/src/definition.ts",
    find: "Schema.decodeUnknownEffect(Shape)(exported)",
    replace: "Effect.succeed(exported as Definition)",
    catcher: { test: report, title: defaults },
  },
  {
    id: "a definition that is not one names no problem",
    file: "packages/host/src/definition.ts",
    find: "value: ${error.message}`",
    replace: "value`",
    catcher: { test: report, title: defaults },
  },
  {
    id: "settings may declare enabled",
    file: "packages/host/src/definition.ts",
    find: "if (settings !== undefined && declaresEnabled(SchemaAST.toEncoded(settings.ast)))",
    replace: "if (false)",
    catcher: { test: report, title: defaults },
  },
  {
    id: "an action needs only a name",
    file: "packages/host/src/definition.ts",
    find: "actions: Schema.Record(Schema.String, Action)",
    replace: "actions: Schema.Record(Schema.String, Schema.Struct({ name: ActionName }))",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a union's members may declare enabled",
    file: "packages/host/src/definition.ts",
    find: "    return encoded.types.some((member) => declaresEnabled(member, seen));\n",
    replace: "    return false;\n",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a suspended schema may declare enabled",
    file: "packages/host/src/definition.ts",
    find: "  if (SchemaAST.isSuspend(encoded)) return declaresEnabled(encoded.thunk(), seen);\n",
    replace: "",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a default export that throws while the host reads it fails the boot",
    file: "packages/host/src/definition.ts",
    find: "Effect.catchDefect((defect) =>\n      Effect.fail(",
    replace: "Effect.catchDefect((defect) =>\n      Effect.die(",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a cyclic settings schema overflows the search for enabled",
    file: "packages/host/src/definition.ts",
    find: "  if (seen.has(encoded)) return false;\n",
    replace: "",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "an action may belong to another plugin",
    file: "packages/host/src/definition.ts",
    find: ".filter(({ plugin }) => plugin !== api.id)",
    replace: ".filter(() => false)",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a stream action may be a command",
    file: "packages/host/src/definition.ts",
    find: '(kind !== "query" || expose !== "never")',
    replace: '(expose !== "never")',
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a stream action may be offered to the model",
    file: "packages/host/src/definition.ts",
    find: '(kind !== "query" || expose !== "never")',
    replace: '(kind !== "query")',
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a default export that fails its shape loses its id",
    file: "packages/host/src/definition.ts",
    find: "Effect.map(({ api }) => ({ id: api.id }))",
    replace: "Effect.map(() => ({}))",
    catcher: { test: conflict, title: brokenId },
  },
  {
    id: "a default export that throws while the host reads its id fails the boot",
    file: "packages/host/src/definition.ts",
    find: "Effect.catchCause(() => Effect.succeed({}))",
    replace: "Effect.catch(() => Effect.succeed({}))",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a default export's defect becomes text without a fallback",
    file: "packages/host/src/definition.ts",
    find: "${textOf(defect)}",
    replace: "${String(defect)}",
    catcher: { test: thrown, title: textless },
  },
  {
    id: "a definition without defaultEnabled is usable",
    file: "packages/host/src/definition.ts",
    find: "  defaultEnabled: Schema.Boolean,\n",
    replace: "",
    catcher: { test: misfits, title: unusable },
  },
  {
    id: "a misshapen stream says why before the rule it breaks",
    file: "packages/host/src/definition.ts",
    find: "`its streaming action ${name} must be a query with expose never, but it is a ${kind} with expose ${expose}`",
    replace:
      "`its action ${name} streams, so it must be a query with expose never, not a ${kind} with expose ${expose}`",
    catcher: { test: misfits, title: unusable },
  },
];
