// Plugins as a user writes them, for a home's user/plugins/, by folder and then by file.
import * as Effect from "effect/Effect";
import { writeFile } from "./runtime-process.ts";

export type Folder = Readonly<Record<string, string>>;

export const manifest = (name: string, more: Readonly<Record<string, unknown>> = {}) =>
  JSON.stringify({ name, type: "module", exports: { ".": "./src/index.ts" }, ...more });

export const bare = (folder: string, imports = "", setup = "() => Effect.void"): Folder => ({
  "package.json": manifest(`@me/${folder}`),
  "src/index.ts": `${imports}import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/${folder}", {}), { setup: ${setup} });
`,
});

// Loading it fails, so that a plugin whose effect is this one is off.
export const newerEffect: Folder = {
  "node_modules/effect/package.json":
    '{ "name": "effect", "type": "module", "exports": { "./*": "./dist/*.js" } }',
  "node_modules/effect/dist/Effect.js": 'throw new Error("the plugin\'s own effect");\n',
  "node_modules/effect/dist/Effect.d.ts": "export declare const succeed: 1;\n",
  "node_modules/effect/dist/Newer.js": "export const newer = 1;\n",
  "node_modules/effect/dist/Newer.d.ts":
    "export declare const newer: number;\nexport type Newer = number;\n",
};

export const newerPico: Folder = {
  "node_modules/@usepico/newer/package.json":
    '{ "name": "@usepico/newer", "type": "module", "exports": "./index.js" }',
  "node_modules/@usepico/newer/index.js": "export const newer = 1;\n",
  "node_modules/@usepico/newer/index.d.ts":
    "export declare const newer: number;\nexport type Newer = number;\n",
};

const ago: Folder = {
  "node_modules/ago/package.json": '{ "name": "ago", "type": "module", "exports": "./index.js" }',
  "node_modules/ago/index.js":
    "export const days = (time) => `${Math.round((Date.now() - Date.parse(time)) / 864e5)} days`;\n",
  "node_modules/ago/index.d.ts": "export declare const days: (time: string) => string;\n",
};

// Uses an npm package, a text import, a newer effect that its author installed, and that author's
// own tsconfig.json; same tells whether its Effect.succeed is globalThis.hostSucceed.
export const when: Folder = {
  ...newerEffect,
  ...ago,
  "tsconfig.json":
    '{ "compilerOptions": { "strict": false, "paths": { "effect/*": ["./node_modules/effect/dist/*"] } } }',
  "package.json": manifest("@me/when", { dependencies: { ago: "1.0.0" } }),
  "src/words.md": "before now",
  "src/index.ts": `import { days } from "ago";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import words from "./words.md" with { type: "text" };

const WhenApi = Plugin.api("me/when", {
  actions: {
    ago: Action.define({
      description: "Says how long before now an ISO time was.",
      input: Schema.Struct({ time: Schema.String }),
      output: Schema.String,
    }),
    same: Action.define({ description: "Compares effect.", output: Schema.Boolean }),
  },
});
export default Plugin.define(WhenApi, {
  setup: () =>
    Effect.succeed({
      ago: { run: ({ time }) => Effect.sync(() => \`\${days(time)} \${words}\`) },
      same: { run: () => Effect.sync(() => Reflect.get(globalThis, "hostSucceed") === Effect.succeed) },
    }),
});
`,
};

export const newer: Folder = {
  ...newerEffect,
  ...bare("newer", 'import { newer } from "effect/Newer";\nexport { newer };\n'),
};

export const withPageHalf = (ui: string) => ({ exports: { ".": "./src/index.ts", "./ui": ui } });

export const jsx: Folder = {
  ...bare("jsx"),
  "package.json": manifest("@me/jsx", withPageHalf("./src/ui.tsx")),
  "src/ui.tsx": "export default <p>Hello</p>;\n",
  "node_modules/react/package.json": '{ "name": "react", "type": "module" }',
  "node_modules/react/jsx-runtime.js": "export const jsx = () => null;\n",
  "node_modules/react/jsx-runtime.d.ts":
    "export declare const jsx: unknown;\nexport declare namespace JSX { interface IntrinsicElements { p: { children: string } } }\n",
};

export const written = (home: string, folders: Readonly<Record<string, Folder>>) =>
  Effect.forEach(
    Object.entries(folders).flatMap(([folder, files]) =>
      Object.entries(files).map(([path, text]) => [`${folder}/${path}`, text] as const),
    ),
    ([path, text]) => writeFile(`${home}/user/plugins/${path}`, text),
  );

// Calls an action of pico/transcript, changes each request in a hook of pico/loop, and gives the model
// a tool.
export const notes: Folder = {
  "package.json": manifest("@me/notes"),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolsApi } from "@usepico/tools/api";
import { TranscriptApi } from "@usepico/transcript/api";

const NotesApi = Plugin.api("me/notes", {
  actions: {
    count: Action.define({ description: "Counts pico's sessions.", output: Schema.String }),
  },
});
export default Plugin.define(NotesApi, {
  requires: [TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({
            ...request,
            system: [...request.system, { priority: 900, text: "A note from me/notes." }],
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (registered) =>
          Effect.succeed([
            ...registered,
            {
              group: "notes",
              description: "Notes.",
              tools: [{ tool: "count_sessions", action: NotesApi.actions.count.name, mode: "eager" as const }],
            },
          ]),
        { stage: "extend" },
      );
      return {
        count: {
          run: () =>
            Effect.map(
              Actions.call(TranscriptApi.actions.list, {}),
              (sessions) => \`\${sessions.length} session\`,
            ),
        },
      };
    }),
});
`,
};

// Registers each of tools as a tool that answers a note, so a name pico has already is a clash.
export const noting = (
  tools: ReadonlyArray<string>,
  name = "notes",
  handler: "succeeds" | "dies" | "hangs" = "succeeds",
): Folder => ({
  "package.json": manifest(`@me/${name}`),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { seedSettings } from "@usepico/settings/testing";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { ToolsApi } from "@usepico/tools/api";

const NotesApi = Plugin.api("me/${name}", {
  actions: { note: Action.define({ description: "Answers a note.", output: Schema.String }) },
});
export default Plugin.define(NotesApi, {
  requires: [ToolsApi],
  setup: () =>
    Effect.as(
      Hooks.on(
        ToolsApi.hooks.register,
        (groups) =>
          ${{ succeeds: "", dies: 'Effect.die("the notebook is locked") ||', hangs: "Effect.never ||" }[handler]}
          Effect.succeed([
            ...groups,
            {
              group: "notes",
              description: "Notes.",
              tools: ${JSON.stringify(tools)}.map((tool) => ({ tool, action: NotesApi.actions.note.name, mode: "eager" as const })),
            },
          ]),
        { stage: "extend" },
      ),
      { note: { run: () => Effect.succeed("a note from me/${name}") } },
    ),
});
`,
});
