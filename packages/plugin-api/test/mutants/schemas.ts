export default [
  {
    id: "the entry does not export Entry",
    file: "packages/plugin-api/src/index.ts",
    find: 'export { ActionResult, Entry, ModelResult, RunEnd } from "./entry.ts";',
    replace: 'export { ActionResult, ModelResult, RunEnd } from "./entry.ts";',
    catcher: {
      typecheck: "packages/plugin-api/src/entry.test.ts",
      line: 'import { Entry } from "@pico/plugin-api";',
    },
  },
  {
    id: "the entry does not export Message",
    file: "packages/plugin-api/src/index.ts",
    find: 'export { type Context, Message } from "./context.ts";',
    replace: 'export { type Context } from "./context.ts";',
    catcher: {
      typecheck: "packages/plugin-api/src/content.test.ts",
      line: 'import { Message, Seq } from "@pico/plugin-api";',
    },
  },
  {
    id: "the entry does not export Rule",
    file: "packages/plugin-api/src/index.ts",
    find: 'export { type CallFacts, Pointer, Rule } from "./rule.ts";',
    replace: 'export { type CallFacts, Pointer } from "./rule.ts";',
    catcher: {
      typecheck: "packages/plugin-api/src/rule.test.ts",
      line: 'import { Rule } from "@pico/plugin-api";',
    },
  },
  {
    id: "the entry does not export Plugin",
    file: "packages/plugin-api/src/index.ts",
    find: `export { Plugin } from "./plugin.ts";
`,
    replace: "",
    catcher: {
      typecheck: "packages/plugin-api/src/plugin.test.ts",
      line: 'import { Action, Hook, Plugin } from "@pico/plugin-api";',
    },
  },
  {
    id: "88271fc's binding checks a key only when the action has no name",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  const name = Schema.decodeSync(DefinedActionName)(spec.name ?? `${prefix}_${key}`);",
    replace:
      "  const name = Schema.decodeSync(DefinedActionName)(spec.name ?? `${prefix}_${Schema.decodeSync(Kebab)(key)}`);",
    also: [
      {
        find: "          bindAction(plugin, prefix, Schema.decodeSync(Kebab)(key), unbound),",
        replace: "          bindAction(plugin, prefix, key, unbound),",
      },
    ],
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "rejects a bad key on an action that names itself",
    },
  },
  {
    id: "1c599fd's binding has no replay check",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  if (replaySafe && delegates) {\n    throw new Error(`${name}: a command that delegates is not replaySafe`);\n  }\n",
    replace: "",
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "rejects a command that is replay-safe and delegates",
    },
  },
  {
    id: "an image part keeps its bytes when encoded",
    file: "packages/plugin-api/src/content.ts",
    find: "  data: Schema.Uint8ArrayFromBase64,",
    replace: "  data: Schema.Uint8Array,",
    catcher: {
      test: "packages/plugin-api/src/content.test.ts",
      title: "encodes image bytes as base64",
    },
  },
  {
    id: "ModelRef drops effort",
    file: "packages/plugin-api/src/model.ts",
    find: `  effort: Schema.optionalKey(Schema.String),
`,
    replace: "",
    catcher: { test: "packages/plugin-api/src/entry.test.ts", title: "decodes the 17 entries" },
  },
  {
    id: "Direct lists outcome before call",
    file: "packages/plugin-api/src/entry.ts",
    find: '  Schema.TaggedStruct("Direct", { call: CallId, outcome: Outcome }),',
    replace: '  Schema.TaggedStruct("Direct", { outcome: Outcome, call: CallId }),',
    catcher: { test: "packages/plugin-api/src/entry.test.ts", title: "decodes the 17 entries" },
  },
  {
    id: "an entry's kind is any string",
    file: "packages/plugin-api/src/entry.ts",
    find: "    kind: Schema.Literal(kind),",
    replace: "    kind: Schema.String,",
    catcher: { test: "packages/plugin-api/src/entry.test.ts", title: "rejects an unknown kind" },
  },
  {
    id: "a Failure's code is any string",
    file: "packages/plugin-api/src/call.ts",
    find: '    code: Schema.Literals(["failed", "invalid", "denied", "interrupted", "timeout"]),',
    replace: "    code: Schema.String,",
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "rejects a Failure outcome with an unknown code",
    },
  },
  {
    id: "a Failed run-end's error is optional",
    file: "packages/plugin-api/src/entry.ts",
    find: '  Schema.TaggedStruct("Failed", { error: Schema.String }),',
    replace: '  Schema.TaggedStruct("Failed", { error: Schema.optionalKey(Schema.String) }),',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "rejects a Failed run-end without an error",
    },
  },
  {
    id: "Regex names its field pattern",
    file: "packages/plugin-api/src/rule.ts",
    find: "    regex: Schema.String,",
    replace: "    pattern: Schema.String,",
    catcher: { test: "packages/plugin-api/src/rule.test.ts", title: "decodes the guard rules" },
  },
  {
    id: "a Pointer gains a trailing slash when encoded",
    file: "packages/plugin-api/src/rule.ts",
    find: 'import * as Schema from "effect/Schema";',
    replace: `import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";`,
    also: [
      {
        find: `    expected: "a JSON Pointer (RFC 6901), such as /input/command",
  }),`,
        replace:
          '    expected: "a JSON Pointer (RFC 6901), such as /input/command",\n  }),\n).pipe(\n  Schema.decode({\n    decode: SchemaGetter.passthrough(),\n    encode: SchemaGetter.transform((pointer: string) => `${pointer}/`),\n  }),',
      },
    ],
    catcher: { test: "packages/plugin-api/src/rule.test.ts", title: "encodes each decoded rule" },
  },
  {
    id: "Regex skips the compile check",
    file: "packages/plugin-api/src/rule.ts",
    find: "  }).check(compiles),",
    replace: "  }),",
    catcher: {
      test: "packages/plugin-api/src/rule.test.ts",
      title: "rejects a regex that does not compile",
    },
  },
  {
    id: "Pointer is any string",
    file: "packages/plugin-api/src/rule.ts",
    find: `export const Pointer = Schema.String.check(
  Schema.isPattern(/^(?:\\/(?:[^~/]|~[01])*)*$/, {
    expected: "a JSON Pointer (RFC 6901), such as /input/command",
  }),
);`,
    replace: "export const Pointer = Schema.String;",
    catcher: {
      test: "packages/plugin-api/src/rule.test.ts",
      title: "rejects a target that is not a JSON Pointer",
    },
  },
  {
    id: "Exists takes any _tag",
    file: "packages/plugin-api/src/rule.ts",
    find: '  Schema.TaggedStruct("Exists", { target: Pointer }),',
    replace: "  Schema.Struct({ _tag: Schema.String, target: Pointer }),",
    catcher: { test: "packages/plugin-api/src/rule.test.ts", title: "rejects an unknown _tag" },
  },
  {
    id: "actions are named <name>-<key>",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  const name = Schema.decodeSync(DefinedActionName)(spec.name ?? `${prefix}_${key}`);",
    replace:
      "  const name = Schema.decodeSync(DefinedActionName)(spec.name ?? `${prefix}-${key}`);",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "names each action" },
  },
  {
    id: "hooks are named <name>_<key>",
    file: "packages/plugin-api/src/plugin.ts",
    find: "          { name: `${prefix}.${Schema.decodeSync(Kebab)(key)}`, plugin, schema },",
    replace: "          { name: `${prefix}_${Schema.decodeSync(Kebab)(key)}`, plugin, schema },",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "names each action" },
  },
  {
    id: "an action's own name is ignored",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  const name = Schema.decodeSync(DefinedActionName)(spec.name ?? `${prefix}_${key}`);",
    replace: "  const name = Schema.decodeSync(DefinedActionName)(`${prefix}_${key}`);",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "uses an action's own name" },
  },
  {
    id: "expose defaults to eager",
    file: "packages/plugin-api/src/plugin.ts",
    find: '(spec.expose ?? "deferred")',
    replace: '(spec.expose ?? "eager")',
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "defaults an action" },
  },
  {
    id: "the plugin id is only checked to be non-empty",
    file: "packages/plugin-api/src/plugin.ts",
    find: "    const plugin = Schema.decodeSync(PluginId)(id);",
    replace: "    const plugin = Schema.decodeSync(Schema.NonEmptyString)(id);",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "rejects an id" },
  },
  {
    id: "hook keys are not checked",
    file: "packages/plugin-api/src/plugin.ts",
    find: "          { name: `${prefix}.${Schema.decodeSync(Kebab)(key)}`, plugin, schema },",
    replace: "          { name: `${prefix}.${key}`, plugin, schema },",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "rejects an id" },
  },
  {
    id: "an action name is only checked to be non-empty",
    file: "packages/plugin-api/src/ids.ts",
    find: 'export const DefinedActionName = ActionName.check(\n  Schema.isPattern(new RegExp(`^${kebab}(?:_${kebab})?$`), {\n    expected: "an action name, <kebab> or <kebab>_<kebab>",\n  }),\n);',
    replace: "export const DefinedActionName = ActionName;",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "rejects an id" },
  },
  {
    id: "every delegating command is rejected",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  if (replaySafe && delegates) {",
    replace: "  if (delegates) {",
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "rejects a command that is replay-safe and delegates",
    },
  },
  {
    id: "Hooks.run answers with the value it got",
    file: "packages/plugin-api/src/hooks.ts",
    find: "    Hooks.use((hooks) => hooks.run(hook, value, options));",
    replace: "    Hooks.useSync(() => value);",
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations",
    },
  },
  {
    id: "PluginData.dir is empty",
    file: "packages/plugin-api/src/plugin-data.ts",
    find: "  static readonly dir = PluginData.useSync((data) => data.dir);",
    replace: '  static readonly dir = PluginData.useSync(() => "");',
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations",
    },
  },
  {
    id: "the static Delegate.call runs another action",
    file: "packages/plugin-api/src/delegate.ts",
    find: "Delegate.use((delegate) => delegate.call(...args));",
    replace: 'Delegate.use((delegate) => delegate.call("read", ...args.slice(1)));',
    catcher: {
      test: "packages/plugin-api/src/services.test.ts",
      title: "answer through the implementations",
    },
  },
  {
    id: "run-start data may be any value",
    file: "packages/plugin-api/src/entry.ts",
    find: '  entry("run-start", EmptyObject),',
    replace: '  entry("run-start", Schema.Struct({})),',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes run-start and resume only when",
    },
  },
  {
    id: "resume data may be any value",
    file: "packages/plugin-api/src/entry.ts",
    find: '  entry("resume", EmptyObject),',
    replace: '  entry("resume", Schema.Struct({})),',
    catcher: {
      test: "packages/plugin-api/src/entry.test.ts",
      title: "decodes run-start and resume only when",
    },
  },
  {
    id: "an action that leaves input out takes any value",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  const input = spec.input ?? EmptyObject;",
    replace: "  const input = spec.input ?? Schema.Record(Schema.String, Schema.Unknown);",
    catcher: {
      test: "packages/core/src/reply-calls.test.ts",
      title: "of an action that takes no input gets invalid for anything but {}",
    },
  },
  {
    id: "Plugin.api takes an input that is not an object",
    file: "packages/plugin-api/src/plugin.ts",
    find: '  if (root.type !== "object") {',
    replace: "  if (false) {",
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "rejects an input whose JSON Schema root is not an object",
    },
  },
  {
    id: "Plugin.api says nothing of the input root it rejects",
    file: "packages/plugin-api/src/plugin.ts",
    find: "but the root has ${keywordsOf(root)}`,",
    replace: "but the root has something else`,",
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title:
        "rejects an input whose JSON Schema root is not an object, and names what the root has",
    },
  },
  {
    id: "an action that takes no input takes an object with fields",
    file: "packages/plugin-api/src/empty-object.ts",
    find: "fieldsOf(value)?.length === 0",
    replace: "fieldsOf(value) !== undefined",
    catcher: {
      test: "packages/core/src/reply-calls.test.ts",
      title: "of an action that takes no input gets invalid for anything but {}",
    },
  },
  {
    id: "an action that takes no input takes an empty array",
    file: "packages/plugin-api/src/empty-object.ts",
    find: 'typeof value === "object" && value !== null && !Array.isArray(value)',
    replace: 'typeof value === "object" && value !== null',
    catcher: {
      test: "packages/core/src/reply-calls.test.ts",
      title: "of an action that takes no input gets invalid for anything but {}",
    },
  },
  {
    id: "an action that takes no input names only the first field it got",
    file: "packages/plugin-api/src/empty-object.ts",
    find: 'it got ${fields.join(", ")}',
    replace: "it got ${fields[0]}",
    catcher: {
      test: "packages/core/src/reply-calls.test.ts",
      title: "of an action that takes no input gets invalid for anything but {}",
    },
  },
  {
    id: "an action that takes no input dies on a value it cannot print",
    file: "packages/plugin-api/src/empty-object.ts",
    find: "it got ${Formatter.format(value)}",
    replace: "it got ${JSON.stringify(value)}",
    catcher: {
      test: "packages/core/src/actions.test.ts",
      title:
        "gives invalid for a value no JSON holds, cast past the type of an action that takes no input",
    },
  },
  {
    id: "an action that takes no input is offered as any object",
    file: "packages/plugin-api/src/empty-object.ts",
    find: "        Schema.Record(Schema.String, Schema.Never),",
    replace: "        Schema.Record(Schema.String, Schema.Unknown),",
    catcher: {
      test: "packages/core/src/reply-calls.test.ts",
      title: "of an action that takes no input gets invalid for anything but {}",
    },
  },
  {
    id: "define turns every plugin off by default",
    file: "packages/plugin-api/src/plugin.ts",
    find: "defaultEnabled: options.defaultEnabled ?? true,",
    replace: "defaultEnabled: options.defaultEnabled ?? false,",
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "turns a plugin on by default",
    },
  },
  {
    id: "define ignores defaultEnabled",
    file: "packages/plugin-api/src/plugin.ts",
    find: "defaultEnabled: options.defaultEnabled ?? true,",
    replace: "defaultEnabled: true,",
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "turns a plugin on by default",
    },
  },
  {
    id: "an action streams by default",
    file: "packages/plugin-api/src/plugin.ts",
    find: "  const stream = spec.stream ?? false;",
    replace: "  const stream = spec.stream ?? true;",
    catcher: { test: "packages/plugin-api/src/plugin.test.ts", title: "not streaming" },
  },
  {
    id: "a stream query keeps the expose it got",
    file: "packages/plugin-api/src/plugin.ts",
    find: 'expose: stream ? "never" : (spec.expose ?? "deferred"),',
    replace: 'expose: spec.expose ?? (stream ? "never" : "deferred"),',
    catcher: {
      test: "packages/plugin-api/src/plugin.test.ts",
      title: "binds a stream query as a query that streams",
    },
  },
];
