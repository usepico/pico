import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { checkLayout } from "../check-layout.ts";
import { withReadmes } from "../test/readmes.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const check = (files: Record<string, string>) => {
  const root = mkdtempSync(join(tmpdir(), "service-files-"));
  roots.push(root);
  const all = { "package.json": "{}", ...withReadmes(files) };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return checkLayout(root, Object.keys(all));
};

const declared = (path: string, line: number, name: string, file: string) =>
  `${path}:${line} declares the service ${name}; move it to ${file}, the file named for it. Each file holds one concept and is named for it.`;

const implemented = (path: string, line: number, name: string, form: string, file: string) =>
  `${path}:${line} implements the service ${name} with ${form}; implement it in ${file}: the file that declares it, or a file named ${file} in the package that implements it.`;

const sessions = `import * as EffectContext from "effect/Context";
export class Sessions extends EffectContext.Service<Sessions, { readonly exists: boolean }>()(
  "@usepico/kernel-api/Sessions",
) {}
`;
const transcript = `import * as Context from "effect/Context";
export class Transcript extends Context.Service<Transcript, { readonly read: number }>()("Transcript") {}
`;
const api = {
  "packages/kernel-api/package.json": `{ "name": "@usepico/kernel-api", "exports": { ".": "./src/index.ts" } }`,
  "packages/kernel-api/src/index.ts": `export { Sessions } from "./sessions.ts";\nexport * from "./transcript.ts";\n`,
  "packages/kernel-api/src/sessions.ts": sessions,
  "packages/kernel-api/src/transcript.ts": transcript,
};

it("fails each service declared outside the file named for it, in class, const and function form", () => {
  expect(
    check({
      "packages/kernel-api/src/services.ts": `import * as EffectContext from "effect/Context";
export class Sessions extends EffectContext.Service<Sessions, {}>()("Sessions") {}
const HooksService = EffectContext.Service<Hooks, {}>()("Hooks");
export class Hooks extends HooksService {}
`,
      "packages/kernel-api/src/time.ts": `import { Service } from "effect/Context";
export const PluginStore = Service<{ readonly dir: string }>("PluginStore");
`,
    }),
  ).toEqual([
    declared("packages/kernel-api/src/services.ts", 2, "Sessions", "sessions.ts"),
    declared("packages/kernel-api/src/services.ts", 3, "Hooks", "hooks.ts"),
    declared("packages/kernel-api/src/time.ts", 2, "PluginStore", "plugin-store.ts"),
  ]);
});

it("passes each service declared in the file named for it, in class, const and function form", () => {
  expect(
    check({
      "packages/kernel-api/src/sessions.ts": sessions,
      "packages/kernel-api/src/hooks.ts": `import * as EffectContext from "effect/Context";
const HooksService = EffectContext.Service<Hooks, {}>()("Hooks");
export class Hooks extends HooksService {}
`,
      "packages/kernel-api/src/plugin-store.ts": `import * as Context from "effect/Context";
export const PluginStore = Context.Service<{ readonly dir: string }>("PluginStore");
`,
      "packages/kernel/src/store.ts": `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
export class Store extends Context.Service<Store>()("@usepico/kernel/Store", { make: 1 }) {
  static readonly layer = Layer.effect(this, this.make);
}
`,
    }),
  ).toEqual([]);
});

it("fails a service implemented outside the file named for it, as 9b611b3's core layer.ts did", () => {
  expect(
    check({
      ...api,
      "packages/kernel/src/layer.ts": `import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { effect } from "effect/Layer";
import * as Layer from "effect/Layer";
import { Sessions, Transcript } from "@usepico/kernel-api";
export const layer = Layer.effectContext(
  Effect.succeed(
    Context.make(Sessions, Sessions.of({ exists: true })).pipe(
      Context.add(Transcript, Transcript.of({ read: 1 })),
    ),
  ),
);
export const sessions = Layer.succeed(Sessions, { exists: true });
export const transcript = effect(Transcript, Effect.succeed({ read: 1 }));
`,
    }),
  ).toEqual([
    implemented("packages/kernel/src/layer.ts", 8, "Sessions", "Context.make", "sessions.ts"),
    implemented("packages/kernel/src/layer.ts", 8, "Sessions", "Sessions.of", "sessions.ts"),
    implemented("packages/kernel/src/layer.ts", 9, "Transcript", "Context.add", "transcript.ts"),
    implemented("packages/kernel/src/layer.ts", 9, "Transcript", "Transcript.of", "transcript.ts"),
    implemented("packages/kernel/src/layer.ts", 13, "Sessions", "Layer.succeed", "sessions.ts"),
    implemented("packages/kernel/src/layer.ts", 14, "Transcript", "Layer.effect", "transcript.ts"),
  ]);
});

it("passes each service implemented in a file named for it, as 624370b's core sessions.ts and transcript.ts do", () => {
  expect(
    check({
      ...api,
      "packages/kernel/src/sessions.ts": `import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Sessions } from "@usepico/kernel-api";
export const sessions = Layer.effect(Sessions, Effect.succeed(Sessions.of({ exists: true })));
`,
      "packages/kernel/src/transcript.ts": `import * as Layer from "effect/Layer";
import { Transcript } from "@usepico/kernel-api";
export const transcript = Layer.succeed(Transcript, Transcript.of({ read: 1 }));
`,
      "packages/kernel/src/layer.ts": `import * as Layer from "effect/Layer";
import { sessions } from "./sessions.ts";
import { transcript } from "./transcript.ts";
export const layer = Layer.mergeAll(sessions, transcript);
`,
    }),
  ).toEqual([]);
});

it("lets test code declare and implement services anywhere", () => {
  expect(
    check({
      ...api,
      "packages/kernel-api/src/services.test.ts": `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { Sessions } from "@usepico/kernel-api";
class Clock extends Context.Service<Clock, {}>()("Clock") {}
export const core = Layer.succeed(Sessions, Sessions.of({ exists: true }));
`,
      "packages/kernel/test/fake.ts": `import { Sessions } from "@usepico/kernel-api";
export const fake = Sessions.of({ exists: false });
`,
    }),
  ).toEqual([]);
});

it("follows an alias, a namespace import and re-exports to the service an implementation names", () => {
  const layer = "packages/kernel/src/layer.ts";
  expect(
    check({
      ...api,
      "packages/kernel/src/api.ts": `export * from "@usepico/kernel-api";\n`,
      "packages/kernel/src/quoted.ts": `export { "Sessions" as Quoted } from "@usepico/kernel-api";\n`,
      [layer]: `import * as Layer from "effect/Layer";
import { Sessions as SessionService } from "./api.ts";
import * as Api from "@usepico/kernel-api";
import { Quoted } from "./quoted.ts";
export const sessions = Layer.succeed(SessionService, SessionService.of({ exists: true }));
export const transcript = Layer.succeed(Api.Transcript, Api.Transcript.of({ read: 1 }));
export const quoted = Layer.succeed(Quoted, { exists: false });
`,
    }),
  ).toEqual([
    implemented(layer, 5, "Sessions", "Layer.succeed", "sessions.ts"),
    implemented(layer, 5, "Sessions", "SessionService.of", "sessions.ts"),
    implemented(layer, 6, "Transcript", "Layer.succeed", "transcript.ts"),
    implemented(layer, 6, "Transcript", "Api.Transcript.of", "transcript.ts"),
    implemented(layer, 7, "Sessions", "Layer.succeed", "sessions.ts"),
  ]);
});

it("passes an object that shares a service's name but is not the service", () => {
  expect(
    check({
      ...api,
      "packages/kernel/src/count.ts": `const Sessions = { of: (n: number) => n };
export const three = Sessions.of(3);
`,
      "packages/kernel/src/tally.ts": `export const Transcript = { of: (n: number) => n };\n`,
      "packages/kernel/src/total.ts": `import * as Layer from "effect/Layer";
import { Transcript } from "./tally.ts";
export const four = Transcript.of(4);
export const layer = Layer.succeed(Transcript, 4);
`,
    }),
  ).toEqual([]);
});

it("follows a namespace re-export and a default export to the service an implementation names", () => {
  const layer = "packages/kernel/src/layer.ts";
  expect(
    check({
      ...api,
      "packages/kernel-api/src/delegate.ts": `import * as Context from "effect/Context";
export default class Delegate extends Context.Service<Delegate, { readonly id: string }>()("Delegate") {}
`,
      "packages/kernel/src/api.ts": `export * as services from "@usepico/kernel-api";\n`,
      "packages/kernel/src/main-transcript.ts": `import { Transcript } from "@usepico/kernel-api";\nexport default Transcript;\n`,
      [layer]: `import * as Layer from "effect/Layer";
import { services } from "./api.ts";
import MainTranscript from "./main-transcript.ts";
import Helper from "../../kernel-api/src/delegate.ts";
export const sessions = Layer.succeed(services.Sessions, {});
export const transcript = Layer.succeed(MainTranscript, MainTranscript.of({ read: 1 }));
export const delegate = Layer.succeed(Helper, { id: "d" });
`,
    }),
  ).toEqual([
    implemented(layer, 5, "Sessions", "Layer.succeed", "sessions.ts"),
    implemented(layer, 6, "Transcript", "Layer.succeed", "transcript.ts"),
    implemented(layer, 6, "Transcript", "MainTranscript.of", "transcript.ts"),
    implemented(layer, 7, "Delegate", "Layer.succeed", "delegate.ts"),
  ]);
});

it("passes a parameter or local that shadows an imported service's name, and fails the import beside it", () => {
  const count = "packages/kernel/src/count.ts";
  expect(
    check({
      ...api,
      [count]: `import { Sessions } from "@usepico/kernel-api";
type Counter = { readonly of: (n: number) => number };
export function byParameter(Sessions: Counter) {
  return Sessions.of(3);
}
export const byPattern = ({ Sessions }: { readonly Sessions: Counter }) => Sessions.of(4);
export const byLocal = () => {
  const Sessions = { of: (n: number) => n };
  return Sessions.of(5);
};
export const byCatch = () => {
  try {
    return 0;
  } catch (Sessions: any) {
    return Sessions.of(6);
  }
};
export const bySwitch = (n: number) => {
  switch (n) {
    case 1:
      const Sessions = { of: (k: number) => k };
      return Sessions.of(7);
  }
};
export const byLoop = (list: ReadonlyArray<Counter>) => {
  for (const Sessions of list) Sessions.of(8);
  for (let Sessions = list[0]; Sessions !== undefined; ) return Sessions.of(9);
};
export class ByStaticBlock {
  static {
    const Sessions = { of: (n: number) => n };
    Sessions.of(10);
  }
}
export const real = () => Sessions.of({ exists: true });
`,
    }),
  ).toEqual([implemented(count, 35, "Sessions", "Sessions.of", "sessions.ts")]);
});

it("passes a parameter that shadows the Service factory or the Layer and Context namespaces, and fails the imports beside it", () => {
  const build = "packages/kernel/src/build.ts";
  expect(
    check({
      ...api,
      [build]: `import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { Service } from "effect/Context";
import { Sessions } from "@usepico/kernel-api";
export const label = (Service: (key: string) => string) => {
  const Label = Service("x");
  return Label;
};
export const wrap = (Layer: { succeed: Function }, Context: { make: Function }) => [
  Layer.succeed(Sessions, {}),
  Context.make(Sessions, {}),
];
export const Notes = Service<{ readonly n: number }>("Notes");
export const real = Layer.succeed(Sessions, Sessions.of({ exists: true }));
`,
    }),
  ).toEqual([
    declared(build, 13, "Notes", "notes.ts"),
    implemented(build, 14, "Sessions", "Layer.succeed", "sessions.ts"),
    implemented(build, 14, "Sessions", "Sessions.of", "sessions.ts"),
  ]);
});
